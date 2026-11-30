// Werkzeugbau, Teil-Cache und Handle-Eigentum.
//
// Werkzeuge sind reine Daten (Art und Maße im Koordinatensystem des Ziels); werkzeugBauen macht daraus EIN Kern-Handle.
// Arten: zylinder, kegel, prisma, tropfen (bohrgeometrie.ts, aus der Bohrung herausgelöst), quader, rundquader (rundrechteck.ts),
// achteck (Inkreis r, Flächen quer zu u und v – „offen“ für die Armierung), umriss (Kontur2D über profilbau.ts) und drehprofil
// ((r, z)-Kontur, drehprofil.ts, Kern-Methode drehen). Zwischenstände (Kurven, Regionen) gehen nach dem Bau gleich über sicherFreigeben.
//
// Teil-Cache (Werkzeugbau): je Schlüssel EIN Handle – ein zweites gleiches Werkzeug kostet keinen Kernaufruf. Er lebt
// einen Befehlslauf (werkzeugbauFuer(k): Handles über k.belegen, am Laufende leeren; kein globaler Pin). Der
// Referenzzähler zählt Sitzungen (eine Sitzung = ein Bau bzw. eine Vorschau): Was eine Sitzung genommen hat, bleibt,
// bis sie es abgibt. Über der Grenze verdrängt der Cache Einträge mit Zähler 0, die ältesten zuerst, und gibt sie frei.
// Ein Eintrag, dessen Handle in Szene oder Verlauf gegangen ist (Sitzung.uebernehmen – eine Serie teilt sich so ein
// Handle), wird nie freigegeben, nur vergessen.
//
// Handle-Eigentum: belegt (ein laufender Befehl hat es erzeugt) · im Cache (mit Zähler) · übernommen
// (Szene, Verlauf mit allen Undo/Redo-Ständen, Merkmal-Basen, Regionen). K0 `freigeben` nur über sicherFreigeben: es gibt
// nur frei, was weder in der lebend-Menge (eigentumEinrichten, die Oberfläche liefert Szene ∪ Verlauf ∪ Regionen) noch in
// einem Cache mit Zähler > 0 bzw. übernommen steht. Ohne eingerichtete lebend-Menge gibt es NICHTS frei – dann räumt nur
// `aufraeumen` je Epoche (so bleibt alles beim Alten, solange die Oberfläche die Menge nicht nennt, z. B. in Tests ohne
// sie). Ein direkter K0-Aufruf (freigeben) aus Befehlen ist verboten.
// vor dem Speicher-Neustart leert teilCacheLeeren() alle Teil-Caches; die genannten Handles rettet der Speicher-Neustart (K6) nicht.
//
// Überstand: Werkzeugkanten liegen nie tangential oder deckungsgleich zu Körperflächen; Überstand gibt es
// nur, wo ein Werkzeug durch eine Fläche austritt (offene Enden 0,5 mm nach außen, Anbauten 0,01 mm versenkt);
// maßgebende Flächen (Bohrungsmantel, Taschenwand) wachsen nie radial. ueberstandPruefen prüft das rein (Tests).

import type { Kontext } from "../befehle/rahmen.ts";
import { flaeche, grenzen, type Kontur2D } from "../geometrie/kontur2d.ts";
import { konturHochziehen } from "../geometrie/profilbau.ts";
import { type Ebene, type Handle, KernFehler, type KernV2, type KurvenDef, type Vec3 } from "../kern2/protokoll.ts";
import { istHandle } from "../kern2/umschreiben.ts";
import { handlesVon } from "../szene/szene.ts";
import type { Werkzeug as LochWerkzeug } from "./bohrgeometrie.ts";
import { bogenDurch, type DrehProfil, drehprofilBauen, type DrehSystem, pappusVolumen } from "./drehprofil.ts";
import { einheit, kreuz, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import { rundquaderBauen, rundrechteckFlaeche } from "./rundrechteck.ts";
import { tr } from "../sprache/sprache.ts";

// ── Werkzeuge ──────────────────────────────────────────────────────────────────────────────────────────────

export type Werkzeug =
  | LochWerkzeug // zylinder, kegel, prisma, tropfen (mit Rolle der Bohrung)
  | { art: "quader"; ecke: Vec3; groesse: Vec3; rolle?: string } // achsparallel, ecke = kleinste Ecke
  | { art: "rundquader"; ebene: Ebene; mitte: [number, number]; breite: number; tiefe: number; radius: number; hoehe: number; rolle?: string }
  // Achteck mit Inkreis r (Umkreis r/cos 22,5°), Flächen quer zu u und v; von basis längs achse um hoehe
  | { art: "achteck"; basis: Vec3; achse: Vec3; u: Vec3; r: number; hoehe: number; rolle?: string }
  | { art: "umriss"; ebene: Ebene; kontur: Kontur2D; hoehe: number; rolle?: string } // längs der Normale
  | { art: "drehprofil"; profil: DrehProfil; system?: DrehSystem; winkel?: number; start?: number; rolle?: string };
export type WerkzeugArt = Werkzeug["art"];

export interface BauHilfe {
  signal?: AbortSignal;
  belegen?: (h: Handle) => void; // jedes neue Handle sofort (auch Zwischenstände)
}
export interface Gebaut {
  handle: Handle;
  zwischen: Handle[]; // Kurven, Regionen … – nach dem Bau entbehrlich
}

const fehler = (text: string, code: KernFehler["code"] = "ungueltige_eingabe") => new KernFehler({ code, text });

// Ecken des Achtecks (Umkreis R = r/cos(π/8), Ecken bei 22,5° + k·45° von u) in der Ebene durch basis ⊥ achse
export function achteckPunkte(w: Extract<Werkzeug, { art: "achteck" }>): Vec3[] {
  const a = einheit(w.achse);
  const u = einheit(minus(w.u, mal(a, punkt(w.u, a))));
  if (!(laenge(w.achse) > 0) || !(laenge(u) > 0.5)) throw fehler(tr("Achteck: Achse und u müssen verschieden sein"));
  const v = kreuz(a, u);
  const R = w.r / Math.cos(Math.PI / 8);
  return Array.from({ length: 8 }, (_, k) => {
    const t = Math.PI / 8 + (k * Math.PI) / 4;
    return plus(w.basis, plus(mal(u, R * Math.cos(t)), mal(v, R * Math.sin(t))));
  });
}

// ── Angleich fast achsparalleler Werkzeuge ────────────────────────────────────────────
// Liegt eine Werkzeugfläche fast, aber nicht genau parallel zu einer Hauptachse – etwa eine um 0,002° aus der
// Senkrechten geneigte Seite eines Prismas –, schneidet sie einen Zylinder längs dieser Achse in einer Ellipse mit
// kilometerlanger Halbachse. Beide Kerne (OpenCascade) finden die Schnittkurve dann je nach Lage nicht und lassen das
// Werkzeug ganz weg: abziehen ändert nichts, schneiden ist leer, vereinen verliert sogar den Körper (gemessen am
// Deko-Lampenschirm und im Fenster 2e-5 … 3e-5 rad an einem Rohr; vertrag-test „Prisma 0,002°“). Darum stellt
// werkzeugBauen solche Richtungen und Kanten vor dem Bau genau achsparallel – nur unterhalb der Modelliergenauigkeit:
// - Neigung bis ANGLEICH_WINKEL = 1e-3 rad (0,057°): so grob legen beide Kerne nach jedem Boolean benachbarte Flächen
//   zusammen (SimplifyResult mit Winkeltoleranz 1e-3) – eine kleinere Neigung gilt dort ohnehin als keine;
// - kein Punkt des Werkzeugs wandert mehr als ANGLEICH_VERSATZ = 1e-4 mm: die Rasterweite aller Konturen
//   (kontur2d PRAEZISION), das Zehnfache der Fuzzy-Toleranz der Booleans (1e-5), ein Zehntel der feinsten Anzeige
//   (0,001 mm) und ein Zwanzigstel der feinsten Export-Toleranz (sehrFein 0,002 mm) – kein angezeigtes Maß und kein
//   exportiertes Netz ändert sich. Das Budget gilt für alles zusammen: Profil und Richtung eines Prismas (auch das
//   Ende der Hochzieh-Richtung), Normale und X-Richtung einer Ebene, Achse und u bzw. x. Gemessen wird an Punkten, deren
//   Hülle das Werkzeug einschließt (Ecken, Ecken der Hülle im eigenen System, Vieleck um den Kreis des Tropfenbogens) –
//   dazwischen mittelt sich die Verschiebung (affin bzw. linear zwischen Ecken), die größte liegt also an einem von
//   ihnen. Passen beide Teile zusammen nicht, wird nur der erste angeglichen, sonst nur der zweite, sonst nichts
//   (ersterImBudget).
// Größere Neigungen sind gewollt und bleiben; scheitert der Kern an ihnen, meldet er es (Spurprüfung im Boolean).
// Angeglichen werden Achsen und Richtungen (fast verschwindende Anteile → 0) und die Kanten ebener Prismenprofile
// (fast achsparallel → genau, die Ecken einer Kante teilen dann die Lage quer zur Achse). Umriss-Konturen behalten
// ihre Kanten (Bögen hängen an den Ecken), nur ihre Ebene wird angeglichen.
export const ANGLEICH_WINKEL = 1e-3; // rad
export const ANGLEICH_VERSATZ = 1e-4; // mm
const SIN_ANGLEICH = Math.sin(ANGLEICH_WINKEL);

// Richtung mit fast verschwindenden Anteilen (|Anteil| ≤ sin ANGLEICH_WINKEL · Länge) → genau 0; die übrigen Anteile
// bleiben (die Kerne normieren Richtungen selbst), nur ein einzelner verbleibender wird genau ±Länge (eine
// Einheitsrichtung also genau ±1). sehne: Abstand zwischen alter und neuer Einheitsrichtung. null: nichts
// anzugleichen oder Winkel zu groß – die Verschiebung prüft der Aufrufer.
function richtungRund(d: Vec3): { neu: Vec3; sehne: number } | null {
  const l = laenge(d);
  if (!(l > 0 && Number.isFinite(l))) return null;
  const klein = d.map((x) => x !== 0 && Math.abs(x) <= SIN_ANGLEICH * l);
  if (!klein.includes(true)) return null;
  const g = d.map((x, i) => (klein[i] ? 0 : x)) as Vec3;
  if (!(laenge(g) > 0)) return null;
  const rund = Math.abs(l - Math.round(l)) <= 1e-12 * l ? Math.round(l) : l;
  const neu: Vec3 = g.filter((x) => x !== 0).length === 1 ? (g.map((x) => (x === 0 ? 0 : Math.sign(x) * rund)) as Vec3) : g;
  const sehne = laenge(minus(einheit(neu), mal(d, 1 / l)));
  return 2 * Math.asin(Math.min(1, sehne / 2)) <= ANGLEICH_WINKEL ? { neu, sehne } : null;
}
// Werkzeug, das sich nur um einen Punkt dreht (Zylinder, Kegel, Vieleck-Normale): reichweite = größter Abstand eines
// Werkzeugpunkts vom Drehpunkt – er wandert höchstens reichweite mal die Sehne
function richtungGleich(d: Vec3, reichweite: number): Vec3 | null {
  const g = richtungRund(d);
  return g && reichweite * g.sehne <= ANGLEICH_VERSATZ ? g.neu : null;
}
const groesster = (punkte: readonly Vec3[], um: Vec3) => punkte.reduce((m, p) => Math.max(m, laenge(minus(p, um))), 0);
const weiteste = (vorher: readonly Vec3[], nachher: readonly Vec3[]) => vorher.reduce((m, p, i) => Math.max(m, laenge(minus(nachher[i], p))), 0);
// Erster Vorschlag (beide Teile, nur der erste, nur der zweite), bei dem kein Punkt mehr als ANGLEICH_VERSATZ wandert;
// `punkte` liefert die einschließenden Punkte eines Vorschlags in derselben Reihenfolge wie `vorher`
function ersterImBudget<T>(vorschlaege: readonly (T | null)[], punkte: (x: T) => Vec3[], vorher: readonly Vec3[]): T | null {
  for (const v of vorschlaege) if (v !== null && weiteste(vorher, punkte(v)) <= ANGLEICH_VERSATZ) return v;
  return null;
}
// Punkt (u, v, Höhe) im System einer Ebene wie rundrechteck.ts und profilbau.ts: X senkrecht zur Normale projiziert,
// Y = Normale × X
function imSystem(e: Ebene, [u, v, h]: Vec3): Vec3 {
  const n = einheit(e.normale), x = einheit(minus(e.xRichtung, mal(n, punkt(e.xRichtung, n))));
  return plus(e.ursprung, plus(mal(x, u), plus(mal(kreuz(n, x), v), mal(n, h))));
}
// Ecken des Quaders [u0, u1] × [v0, v1] × [h0, h1] (im System einer Ebene)
const quaderEcken = (u0: number, u1: number, v0: number, v1: number, h0: number, h1: number): Vec3[] => [u0, u1].flatMap((u) => [v0, v1].flatMap((v) => [h0, h1].map((h): Vec3 => [u, v, h])));
// Ecken des n-Ecks, das den ganzen Kreis durch a, m, b umschließt (Umkreis r / cos(π/n)): ihre Hülle enthält den
// Kreis samt Bogen (leer, wenn die Punkte auf einer Geraden liegen)
function kreisDurch(a: Vec3, m: Vec3, b: Vec3, n: number): Vec3[] {
  const p = minus(a, b), q = minus(m, b), pq = kreuz(p, q), l2 = punkt(pq, pq);
  if (!(l2 > 1e-24 * punkt(p, p) * punkt(q, q))) return [];
  const mitte = plus(b, mal(kreuz(minus(mal(q, punkt(p, p)), mal(p, punkt(q, q))), pq), 1 / (2 * l2)));
  const r = laenge(minus(a, mitte)) / Math.cos(Math.PI / n), e1 = einheit(minus(a, mitte)), e2 = kreuz(einheit(pq), e1);
  return Array.from({ length: n }, (_, i) => plus(mitte, plus(mal(e1, r * Math.cos((2 * Math.PI * i) / n)), mal(e2, r * Math.sin((2 * Math.PI * i) / n)))));
}
// Punkt auf die Ebene durch `um` mit Normale n (Einheitsvektor) projizieren
const aufEbene = (p: Vec3, um: Vec3, n: Vec3): Vec3 => minus(p, mal(n, punkt(minus(p, um), n)));
// Mittel gleicher Werte bleibt genau der Wert (sonst rundete (a + a + a) / 3 manchmal daneben)
const mittel = (x: readonly number[]) => (x.every((v) => v === x[0]) ? x[0] : x.reduce((s, v) => s + v, 0) / x.length);

// Ebenes Vieleck (Prismenprofil): erst die Normale (aus den Ecken, Newell) angleichen – Drehung um den Schwerpunkt der
// Ecken, Ecken außerhalb der neuen Ebene darauf projiziert –, dann jede fast zu einer Hauptachse parallele Kante genau
// parallel, nur für Achsen genau in der Ebene: Ecken, die solche Kanten verbinden, bekommen in den beiden anderen
// Koordinaten das Mittel (das bleibt in der Ebene, weil deren Normale längs der Achse 0 hat). Jede Ecke wandert
// insgesamt höchstens ANGLEICH_VERSATZ. Nicht ebene oder entartete Vielecke bleiben, wie sie sind (das prüft der Kern).
function vieleckGleich(punkte: readonly Vec3[]): { punkte: Vec3[]; normale: Vec3; gedreht: boolean } | null {
  if (punkte.length < 3) return null;
  const mitte = mal(punkte.reduce<Vec3>((s, p) => plus(s, p), [0, 0, 0]), 1 / punkte.length);
  const groesse = Math.max(1, groesster(punkte, mitte));
  const s = vektorFlaeche(punkte);
  if (!(laenge(s) > 1e-12 * groesse * groesse)) return null;
  let n = einheit(s);
  if (punkte.some((p) => Math.abs(punkt(minus(p, mitte), n)) > 1e-9 * groesse)) return null; // nicht eben
  const ps = punkte.map((p) => [...p] as Vec3);
  const versatz = ps.map(() => 0);
  let gedreht = false, geaendert = false;
  const ng = richtungGleich(n, groesster(punkte, mitte));
  if (ng) {
    n = einheit(ng);
    ps.forEach((p, i) => {
      const d = punkt(minus(p, mitte), n);
      if (Math.abs(d) <= 1e-12 * groesse) return; // liegt schon in der Ebene (Rundung)
      ps[i] = minus(p, mal(n, d));
      versatz[i] = Math.abs(d);
      gedreht = geaendert = true;
    });
  }
  for (let k = 0; k < 3; k++) {
    if (n[k] !== 0) continue; // Achse k liegt nicht genau in der Ebene
    const [j, l] = [(k + 1) % 3, (k + 2) % 3];
    const eltern = ps.map((_, i) => i);
    const wurzel = (i: number): number => (eltern[i] === i ? i : (eltern[i] = wurzel(eltern[i])));
    for (let i = 0; i < ps.length; i++) {
      const b = (i + 1) % ps.length, e = minus(ps[b], ps[i]), le = laenge(e);
      if (le > 0 && Math.hypot(e[j], e[l]) <= SIN_ANGLEICH * le) eltern[wurzel(i)] = wurzel(b);
    }
    const klassen = new Map<number, number[]>();
    ps.forEach((_, i) => klassen.set(wurzel(i), [...(klassen.get(wurzel(i)) ?? []), i]));
    for (const g of klassen.values()) {
      if (g.length < 2) continue;
      const mj = mittel(g.map((i) => ps[i][j])), ml = mittel(g.map((i) => ps[i][l]));
      const weg = g.map((i) => Math.hypot(ps[i][j] - mj, ps[i][l] - ml));
      if (weg.every((d) => d === 0) || g.some((i, x) => versatz[i] + weg[x] > ANGLEICH_VERSATZ)) continue;
      g.forEach((i, x) => {
        ps[i][j] = mj;
        ps[i][l] = ml;
        versatz[i] += weg[x];
      });
      geaendert = true;
    }
  }
  return geaendert ? { punkte: ps, normale: n, gedreht } : null;
}

// Ebene (Normale, X-Richtung) angleichen, gedreht um ihren Ursprung: die Normale, die X-Richtung danach senkrecht zur
// neuen Normale und selbst angeglichen (Drehung in der Ebene). `ecken`: Ecken der Werkzeughülle im System der Ebene
// (u, v, Höhe) – alle zusammen höchstens ANGLEICH_VERSATZ. null: unverändert.
function ebeneGleich(e: Ebene, ecken: readonly Vec3[]): Ebene | null {
  const ng = richtungRund(e.normale);
  const n = ng && einheit(ng.neu);
  const mitN: Ebene | null = ng && n && { ursprung: e.ursprung, normale: ng.neu, xRichtung: einheit(minus(e.xRichtung, mal(n, punkt(e.xRichtung, n)))) };
  const mitX = (b: Ebene): Ebene | null => {
    const xg = richtungRund(b.xRichtung);
    return xg && { ...b, xRichtung: einheit(xg.neu) };
  };
  return ersterImBudget([mitN && mitX(mitN), mitN, mitX(e)], (b) => ecken.map((q) => imSystem(b, q)), ecken.map((q) => imSystem(e, q)));
}

type Art<A extends WerkzeugArt> = Extract<Werkzeug, { art: A }>;

// Werkzeug mit fast achsparallelen Richtungen und Kanten → genau achsparallel (siehe oben); unverändert: dasselbe Objekt
export function werkzeugAngleichen(w: Werkzeug): Werkzeug {
  switch (w.art) {
    case "zylinder": {
      const a = richtungGleich(w.achse, Math.hypot(w.hoehe, w.radius));
      return a ? { ...w, achse: a } : w;
    }
    case "kegel": {
      const a = richtungGleich(w.achse, Math.hypot(w.hoehe, Math.max(w.radius1, w.radius2)));
      return a ? { ...w, achse: a } : w;
    }
    case "quader":
      return w;
    case "prisma": {
      // Profil (Ecken unten) und Richtung zusammen: gemessen an den Ecken unten und am Ende der Hochzieh-Richtung
      const v = vieleckGleich(w.punkte);
      const r = richtungRund(w.richtung)?.neu ?? null;
      const ecken = (punkte: readonly Vec3[], richtung: Vec3) => [...punkte, ...punkte.map((p) => plus(p, mal(einheit(richtung), w.hoehe)))];
      type Vorschlag = { v: typeof v; r: Vec3 | null };
      const g = ersterImBudget<Vorschlag>([v && r && { v, r }, v && { v, r: null }, r && { v: null, r }], (x) => ecken(x.v?.punkte ?? w.punkte, x.r ?? w.richtung), ecken(w.punkte, w.richtung));
      if (!g) return w;
      const punkte = g.v?.punkte ?? w.punkte;
      // Die Ebene (nur Beschreibung, gebaut wird aus den Ecken) dreht mit, wenn sie das Profil beschrieb
      const n0 = laenge(w.ebene.normale) > 0 ? einheit(w.ebene.normale) : null;
      const mit = g.v?.gedreht && n0 && Math.abs(punkt(n0, g.v.normale)) > 1 - 1e-6;
      const ebene = mit ? { ...w.ebene, ursprung: aufEbene(w.ebene.ursprung, punkte[0], g.v!.normale), normale: punkt(n0, g.v!.normale) < 0 ? mal(g.v!.normale, -1) : g.v!.normale } : w.ebene;
      return { ...w, ebene, punkte, richtung: g.r ?? w.richtung };
    }
    case "achteck": {
      // Achse und u zusammen: gemessen an den acht Ecken unten und oben
      if (!(w.r > 0) || !(w.hoehe > 0)) return w; // ungültig – das meldet werkzeugBauen
      const ecken = (x: Art<"achteck">): Vec3[] => {
        try {
          const p = achteckPunkte(x), d = mal(einheit(x.achse), x.hoehe);
          return [...p, ...p.map((q) => plus(q, d))];
        } catch {
          return Array.from({ length: 16 }, (): Vec3 => [Infinity, Infinity, Infinity]); // Achse ∥ u: nie im Budget
        }
      };
      const vorher = ecken(w);
      if (!vorher.every((p) => p.every(Number.isFinite))) return w; // Achse und u fallen zusammen – meldet werkzeugBauen
      const a = richtungRund(w.achse)?.neu;
      const mitA: Art<"achteck"> | null = a ? { ...w, achse: a, u: minus(w.u, mal(einheit(a), punkt(w.u, einheit(a)))) } : null;
      const mitU = (b: Art<"achteck">): Art<"achteck"> | null => {
        const u = richtungRund(b.u)?.neu;
        return u ? { ...b, u } : null;
      };
      return ersterImBudget([mitA && mitU(mitA), mitA, mitU(w)], ecken, vorher) ?? w;
    }
    case "tropfen": {
      // Ebene (alle Punkte auf die neue projiziert) und Richtung zusammen: gemessen an den Punkten, am 32-Eck um den
      // ganzen Kreis des Bogens (schließt ihn ein) und je am Ende der Hochzieh-Richtung
      const o = w.ebene.ursprung;
      const alle = [w.bogen.a, w.bogen.m, w.bogen.b, w.spitze, ...w.punkte, ...kreisDurch(w.bogen.a, w.bogen.m, w.bogen.b, 32)];
      const ng = richtungRund(w.ebene.normale)?.neu ?? null;
      const r = richtungRund(w.richtung)?.neu ?? null;
      type Vorschlag = { n: Vec3 | null; r: Vec3 | null };
      const punkteVon = (x: Vorschlag) => {
        const auf = (p: Vec3) => (x.n ? aufEbene(p, o, einheit(x.n)) : p), d = mal(einheit(x.r ?? w.richtung), w.hoehe);
        return alle.flatMap((p) => [auf(p), plus(auf(p), d)]);
      };
      const g = ersterImBudget<Vorschlag>([ng && r && { n: ng, r }, ng && { n: ng, r: null }, r && { n: null, r }], punkteVon, punkteVon({ n: null, r: null }));
      if (!g) return w;
      if (!g.n) return { ...w, richtung: g.r! };
      const n = einheit(g.n), auf = (p: Vec3) => aufEbene(p, o, n);
      return {
        ...w,
        ebene: { ursprung: o, normale: g.n, xRichtung: einheit(minus(w.ebene.xRichtung, mal(n, punkt(w.ebene.xRichtung, n)))) },
        bogen: { a: auf(w.bogen.a), m: auf(w.bogen.m), b: auf(w.bogen.b) },
        spitze: auf(w.spitze),
        punkte: w.punkte.map(auf),
        richtung: g.r ?? w.richtung,
      };
    }
    case "rundquader": {
      const [mu, mv] = w.mitte;
      const e = ebeneGleich(w.ebene, quaderEcken(mu - w.breite / 2, mu + w.breite / 2, mv - w.tiefe / 2, mv + w.tiefe / 2, 0, w.hoehe));
      return e ? { ...w, ebene: e } : w;
    }
    case "umriss": {
      const g = grenzen(w.kontur) ?? { min: [0, 0], max: [0, 0] };
      const e = ebeneGleich(w.ebene, quaderEcken(g.min[0], g.max[0], g.min[1], g.max[1], 0, w.hoehe));
      return e ? { ...w, ebene: e } : w;
    }
    case "drehprofil": {
      if (!w.system) return w; // Standard: Z-Achse, genau
      // Achse und x zusammen: gemessen an den Ecken des Quaders um den Drehkörper (|r| ≤ rmax, z von z0 bis z1; Bögen
      // mit ihrem ganzen Kreis) im System (x, Achse × x, Achse)
      let rmax = 0, z0 = Infinity, z1 = -Infinity;
      const nimm = (r: number, z: number) => {
        rmax = Math.max(rmax, Math.abs(r));
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
      };
      let vor = w.profil.start;
      nimm(...vor);
      for (const s of w.profil.segmente) {
        if (s.art === "bogen") {
          const b = bogenDurch(vor, s.ueber, s.nach);
          if (b) for (const dz of [-b.radius, b.radius]) nimm(Math.abs(b.mitte[0]) + b.radius, b.mitte[1] + dz);
          nimm(...s.ueber);
        }
        nimm(...s.nach);
        vor = s.nach;
      }
      const ecken = quaderEcken(-rmax, rmax, -rmax, rmax, z0, z1);
      const punkteVon = (s: DrehSystem) => ecken.map((q) => imSystem({ ursprung: s.ursprung, normale: s.achse, xRichtung: s.x }, q));
      const a = richtungRund(w.system.achse)?.neu;
      const mitA: DrehSystem | null = a ? { ...w.system, achse: a, x: einheit(minus(w.system.x, mal(einheit(a), punkt(w.system.x, einheit(a))))) } : null;
      const mitX = (b: DrehSystem): DrehSystem | null => {
        const x = richtungRund(b.x)?.neu;
        return x ? { ...b, x } : null;
      };
      const g = ersterImBudget([mitA && mitX(mitA), mitA, mitX(w.system)], punkteVon, punkteVon(w.system));
      return g ? { ...w, system: g } : w;
    }
  }
}

// Werkzeug → ein Kern-Handle (Körper). Prüft die Maße nicht neu – das tun Planer und Kern (ungueltige_eingabe).
// Fast achsparallele Werkzeuge werden vorher angeglichen (werkzeugAngleichen); Cache-Schlüssel und Sollvolumen
// (werkzeugSchluessel, werkzeugVolumen) bleiben bei den Daten des Aufrufers.
export async function werkzeugBauen(kern: KernV2, eingabe: Werkzeug, o: BauHilfe = {}): Promise<Gebaut> {
  const w = werkzeugAngleichen(eingabe);
  const opt = { signal: o.signal };
  const zwischen: Handle[] = [];
  const neu = (h: Handle) => {
    o.belegen?.(h);
    return h;
  };
  const kurve = async (def: KurvenDef) => {
    const h = neu((await kern.anfrage("kurve", { def }, opt)).kurve);
    zwischen.push(h);
    return h;
  };
  const ziehen = async (profil: Handle, hoehe: number, richtung: Vec3) => neu((await kern.anfrage("hochziehen", { profil, hoehe, richtung }, opt)).koerper);
  switch (w.art) {
    case "zylinder":
      return { handle: neu((await kern.anfrage("primitiv", { def: { art: "zylinder", basis: w.basis, achse: w.achse, radius: w.radius, hoehe: w.hoehe } }, opt)).koerper), zwischen };
    case "kegel":
      return { handle: neu((await kern.anfrage("primitiv", { def: { art: "kegel", basis: w.basis, achse: w.achse, radius1: w.radius1, radius2: w.radius2, hoehe: w.hoehe } }, opt)).koerper), zwischen };
    case "quader":
      return { handle: neu((await kern.anfrage("primitiv", { def: { art: "quader", ecke: w.ecke, groesse: w.groesse } }, opt)).koerper), zwischen };
    case "prisma":
      return { handle: await ziehen(await kurve({ art: "polylinie", punkte: w.punkte, geschlossen: true }), w.hoehe, w.richtung), zwischen };
    case "achteck":
      if (!(w.r > 0) || !(w.hoehe > 0)) throw fehler(tr("Achteck: Inkreis und Höhe müssen größer als 0 sein"));
      return { handle: await ziehen(await kurve({ art: "polylinie", punkte: achteckPunkte(w), geschlossen: true }), w.hoehe, einheit(w.achse)), zwischen };
    case "tropfen": {
      // Exakt: Bogen unten herum + zwei Geraden zur Spitze → Region → hochziehen (Sonde)
      const kurven = [
        await kurve({ art: "bogen3", a: w.bogen.a, m: w.bogen.m, b: w.bogen.b }),
        await kurve({ art: "linie", a: w.bogen.b, b: w.spitze }),
        await kurve({ art: "linie", a: w.spitze, b: w.bogen.a }),
      ];
      const r = (await kern.anfrage("regionen", { ebene: w.ebene, kurven }, opt)).regionen;
      for (const h of r) zwischen.push(neu(h));
      if (r.length !== 1) throw fehler(tr`Tropfenform ergab ${r.length} Bereiche statt einem`);
      return { handle: await ziehen(r[0], w.hoehe, w.richtung), zwischen };
    }
    case "rundquader":
      return rundquaderBauen(kern, w, o);
    case "umriss": {
      const r = await konturHochziehen(kern, w.kontur, { ebene: w.ebene, hoehe: w.hoehe, signal: o.signal, belegen: o.belegen });
      if (r.koerper.length !== 1) throw fehler(tr`Umriss ergab ${r.koerper.length} Körper statt einem`, "geometrie_fehlgeschlagen");
      return { handle: r.koerper[0], zwischen: r.zwischen };
    }
    case "drehprofil": {
      const r = await drehprofilBauen(kern, w.profil, { system: w.system, winkel: w.winkel, start: w.start, signal: o.signal, belegen: o.belegen });
      return { handle: r.handle, zwischen: r.zwischen };
    }
  }
}

// Cache-Schlüssel: die Werkzeugdaten selbst (gleiche Zahlen ⇒ gleiches Werkzeug). Mit Rolle, wie bisher in der Bohrung.
export const werkzeugSchluessel = (w: Werkzeug): string => `w|${JSON.stringify(w)}`;

// Analytisches Volumen (mm³) – Sollwert für Tests, nie aus dem Kern
export function werkzeugVolumen(w: Werkzeug): number {
  switch (w.art) {
    case "zylinder":
      return Math.PI * w.radius * w.radius * w.hoehe;
    case "kegel":
      return ((Math.PI * w.hoehe) / 3) * (w.radius1 * w.radius1 + w.radius1 * w.radius2 + w.radius2 * w.radius2);
    case "quader":
      return Math.abs(w.groesse[0] * w.groesse[1] * w.groesse[2]);
    case "prisma":
      return Math.abs(punkt(vektorFlaeche(w.punkte), einheit(w.richtung))) * Math.abs(w.hoehe);
    case "achteck":
      return 8 * Math.tan(Math.PI / 8) * w.r * w.r * w.hoehe;
    case "tropfen": {
      const r = laenge(minus(w.bogen.m, w.ebene.ursprung)); // Bogen um die Lochmitte, m liegt gegenüber der Spitze
      return ((3 * Math.PI) / 4 + 1) * r * r * Math.abs(w.hoehe);
    }
    case "rundquader":
      return rundrechteckFlaeche(w) * Math.abs(w.hoehe);
    case "umriss":
      return flaeche(w.kontur) * Math.abs(w.hoehe);
    case "drehprofil":
      return pappusVolumen(w.profil, w.winkel ?? 360);
  }
}
// Flächenvektor eines ebenen Vielecks (Newell): Betrag = Fläche, Richtung = Normale
function vektorFlaeche(p: readonly Vec3[]): Vec3 {
  let s: Vec3 = [0, 0, 0];
  for (let i = 0; i < p.length; i++) s = plus(s, kreuz(p[i], p[(i + 1) % p.length]));
  return mal(s, 0.5);
}

// ── Handle-Eigentum ────────────────────────────────────────────────────────────────────────────────────────

let lebendQuelle: (() => Iterable<Handle>) | null = null;
const caches = new Set<Werkzeugbau>(); // Teil-Caches mit Einträgen (für sicherFreigeben und den Speicher-Neustart)

// Die lebend-Menge (Szene ∪ Verlauf mit allen Ständen ∪ Merkmal-Basen ∪ Regionen) einrichten – einmal in der
// Oberfläche (app/zustand.ts), in Tests nach Bedarf; null nimmt sie weg (dann gibt sicherFreigeben nichts frei).
// NICHT hinein gehören belegte Handles des laufenden Befehls: genau die gibt er ja frei.
export function eigentumEinrichten(lebend: (() => Iterable<Handle>) | null): void {
  lebendQuelle = lebend;
}
export const eigentumEingerichtet = () => lebendQuelle !== null;

// K0 nach der Eigentumsregel: frei wird nur, was weder lebend (Quelle + `o.lebend`) noch im Cache gehalten
// (Zähler > 0 oder übernommen) ist. Ohne lebend-Quelle: nichts. Rückgabe: die tatsächlich gesendeten Handles.
export async function sicherFreigeben(kern: KernV2, handles: Iterable<Handle>, o: { lebend?: Iterable<Handle> } = {}): Promise<Handle[]> {
  const quelle = lebendQuelle;
  const kandidaten = [...new Set(handles)].filter((h) => istHandle(h));
  if (!quelle || !kandidaten.length) return [];
  const schutz = new Set<Handle>(quelle());
  for (const h of o.lebend ?? []) schutz.add(h);
  for (const c of caches) c.schuetzen(schutz);
  const frei = kandidaten.filter((h) => !schutz.has(h));
  if (!frei.length) return [];
  // Ungenutzte Cache-Einträge dieser Handles vorher vergessen – sonst lieferte ein späterer Treffer ein totes Handle
  //
  const weg = new Set(frei);
  for (const c of caches) c.entfernen(weg);
  await kern.anfrage("freigeben", { handles: frei });
  return frei;
}

// kern2/client.ts vorNeustart: alle Teil-Caches leeren. Zurück kommen die Handles, die der Speicher-Neustart
// nicht retten muss – nur solche, die nach der Eigentumsregel frei sein dürften (nicht übernommen, nicht lebend). Ohne lebend-Quelle: keine.
export function teilCacheLeeren(): Handle[] {
  const weg: Handle[] = [];
  for (const c of [...caches]) weg.push(...c.vergessen());
  const quelle = lebendQuelle;
  if (!quelle) return [];
  const lebend = new Set(quelle());
  return [...new Set(weg)].filter((h) => !lebend.has(h));
}

// ── Teil-Cache ─────────────────────────────────────────────────────────────────────────────────────────────

export const CACHE_GRENZE = 128; // Einträge je Lauf; darüber werden ungenutzte verdrängt

interface Eintrag {
  readonly schluessel: string;
  readonly versprechen: Promise<Handle>;
  handle?: Handle; // sobald gebaut
  zaehler: number; // Sitzungen, die ihn halten
  takt: number; // letzte Nutzung (älteste werden zuerst verdrängt)
  uebernommen: boolean; // in Szene/Verlauf gegangen: nie freigeben
}

// Was ein Bau (ErzeugerDef.bauen) als `cache` bekommt
export interface TeilCache {
  werkzeug(w: Werkzeug): Promise<Handle>;
  // Beliebiges Teil unter einem Schlüssel (Schale, Fuß-Vorlage, Muster-Kopie …). `bauen` meldet neue Handles über
  // h.belegen; was es als `zwischen` zurückgibt, wird nach dem Bau freigegeben.
  teil(schluessel: string, bauen: (h: BauHilfe) => Promise<Handle | Gebaut>): Promise<Handle>;
}
// Eine Sitzung hält alles, was sie genommen hat (Zähler + 1), bis abgeben()/uebernehmen()
export interface Sitzung extends TeilCache {
  readonly handles: readonly Handle[]; // genommene, fertig gebaute
  abgeben(): void;
  uebernehmen(handles: Iterable<Handle>): void; // diese Handles sind jetzt in Szene/Verlauf – dann abgeben
}

export interface WerkzeugbauOptionen {
  signal?: AbortSignal; // für alle Bauten (Befehlsabbruch)
  belegen?: (h: Handle) => void; // k.belegen
  loesen?: (h: Handle) => void; // k.freigeben (nur die Belegung) – vor dem K0
  lebend?: () => Iterable<Handle>; // zusätzlich geschützt, z. B. die Szene des Laufs
  grenze?: number; // Standard CACHE_GRENZE
}

export class Werkzeugbau implements TeilCache {
  readonly kern: KernV2;
  readonly grenze: number;
  bauten = 0; // Bauten im Kern (auch fehlgeschlagene)
  treffer = 0; // Cache-Treffer
  private o: WerkzeugbauOptionen;
  private eintraege = new Map<string, Eintrag>();
  private eigene = new Set<Handle>(); // alles, was hier entstand und noch nicht freigegeben ist
  private takt = 0;

  constructor(kern: KernV2, o: WerkzeugbauOptionen = {}) {
    this.kern = kern;
    this.o = o;
    this.grenze = o.grenze ?? CACHE_GRENZE;
  }

  get groesse() {
    return this.eintraege.size;
  }
  // Handle eines Cache-Eintrags?
  hat(h: Handle): boolean {
    for (const e of this.eintraege.values()) if (e.handle === h) return true;
    return false;
  }

  // Ohne Sitzung: der Eintrag zählt nur, bis das Handle da ist – danach ist er verdrängbar. Wer das Handle noch
  // braucht (etwa für einen Boolean), nimmt es über eine Sitzung.
  werkzeug(w: Werkzeug): Promise<Handle> {
    const s = this.sitzung();
    return s.werkzeug(w).finally(() => s.abgeben());
  }
  teil(schluessel: string, bauen: (h: BauHilfe) => Promise<Handle | Gebaut>): Promise<Handle> {
    const s = this.sitzung();
    return s.teil(schluessel, bauen).finally(() => s.abgeben());
  }

  sitzung(): Sitzung {
    const genommen = new Set<Eintrag>();
    let offen = true;
    const nehmen = (schluessel: string, bauen: (h: BauHilfe) => Promise<Handle | Gebaut>) => {
      if (!offen) return Promise.reject(new Error(tr("Sitzung schon abgegeben")));
      const e = this.eintrag(schluessel, bauen);
      if (!genommen.has(e)) {
        genommen.add(e);
        e.zaehler++;
      }
      return e.versprechen;
    };
    const abgeben = () => {
      if (!offen) return;
      offen = false;
      for (const e of genommen) e.zaehler--;
      genommen.clear();
      this.kuerzen();
    };
    return {
      werkzeug: (w) => nehmen(werkzeugSchluessel(w), (h) => werkzeugBauen(this.kern, w, h)),
      teil: nehmen,
      get handles() {
        return [...genommen].flatMap((e) => (e.handle === undefined ? [] : [e.handle]));
      },
      abgeben,
      uebernehmen: (handles) => {
        const hs = new Set(handles);
        for (const e of genommen) if (e.handle !== undefined && hs.has(e.handle)) e.uebernommen = true;
        abgeben();
      },
    };
  }

  private eintrag(schluessel: string, bauen: (h: BauHilfe) => Promise<Handle | Gebaut>): Eintrag {
    caches.add(this);
    const da = this.eintraege.get(schluessel);
    if (da) {
      this.treffer++;
      da.takt = ++this.takt;
      return da;
    }
    this.bauten++;
    const meine = new Set<Handle>(); // Handles dieses Baus – scheitert er, gehen sie gleich wieder
    const hilfe: BauHilfe = {
      signal: this.o.signal,
      belegen: (h) => {
        meine.add(h);
        this.eigene.add(h);
        this.o.belegen?.(h);
      },
    };
    const versprechen = (async () => {
      try {
        const g = await bauen(hilfe);
        const handle = typeof g === "number" ? g : g.handle;
        hilfe.belegen!(handle);
        if (typeof g !== "number") {
          const zw = g.zwischen.filter((h) => h !== handle);
          if (zw.length) void this.freigeben(zw).catch(() => {});
        }
        return handle;
      } catch (f) {
        if (meine.size) void this.freigeben(meine).catch(() => {});
        throw f;
      }
    })();
    const e: Eintrag = { schluessel, versprechen, zaehler: 0, takt: ++this.takt, uebernommen: false };
    this.eintraege.set(schluessel, e);
    // Vor jedem Aufrufer (gleiche Reihenfolge der Reaktionen): handle setzen, dann verdrängen
    versprechen.then(
      (h) => {
        if (this.eintraege.get(schluessel) === e) {
          e.handle = h;
          this.kuerzen();
        } else if (!e.uebernommen) void this.freigeben([h]).catch(() => {}); // während des Baus geleert/vergessen
      },
      () => {
        if (this.eintraege.get(schluessel) === e) this.eintraege.delete(schluessel);
      },
    );
    return e;
  }

  // Über der Grenze: ungenutzte, nicht übernommene Einträge, die ältesten zuerst, freigeben. Ohne lebend-Quelle
  // nicht – dann würde nur vergessen, und ein späterer Bau läge doppelt im Kern.
  private kuerzen() {
    if (!lebendQuelle || this.eintraege.size <= this.grenze) return;
    const kandidaten = [...this.eintraege.values()].filter((e) => e.zaehler <= 0 && !e.uebernommen && e.handle !== undefined).sort((a, b) => a.takt - b.takt);
    const weg: Handle[] = [];
    for (const e of kandidaten) {
      if (this.eintraege.size <= this.grenze) break;
      this.eintraege.delete(e.schluessel);
      weg.push(e.handle!);
    }
    if (weg.length) void this.freigeben(weg).catch(() => {});
  }

  // Belegung lösen und nach der Eigentumsregel freigeben (Cache-Einträge und Übernommenes bleiben geschützt)
  async freigeben(handles: Iterable<Handle>): Promise<Handle[]> {
    const hs = [...new Set(handles)];
    if (!hs.length) return [];
    for (const h of hs) this.o.loesen?.(h);
    const frei = await sicherFreigeben(this.kern, hs, { lebend: this.o.lebend?.() });
    for (const h of frei) this.eigene.delete(h);
    return frei;
  }

  /** @internal sicherFreigeben: Einträge dieser Handles vergessen (nur ungeschützte – geschützte kommen nie hierher) */
  entfernen(handles: ReadonlySet<Handle>): void {
    for (const [s, e] of this.eintraege) if (e.handle !== undefined && handles.has(e.handle)) this.eintraege.delete(s);
  }

  /** @internal sicherFreigeben: gehaltene (Zähler > 0) und übernommene Einträge schützen */
  schuetzen(schutz: Set<Handle>): void {
    for (const e of this.eintraege.values()) if (e.handle !== undefined && (e.zaehler > 0 || e.uebernommen)) schutz.add(e.handle);
  }

  // Ende des Laufs (auch Esc): alles, was nicht übernommen ist, freigeben; der Cache ist danach leer
  async leeren(): Promise<Handle[]> {
    const weg = new Set(this.eigene);
    for (const e of this.eintraege.values()) {
      if (e.handle === undefined) continue; // läuft noch: gibt sich nach dem Bau selbst frei (siehe eintrag)
      if (e.uebernommen) weg.delete(e.handle);
      else weg.add(e.handle);
    }
    this.eintraege.clear();
    caches.delete(this);
    return this.freigeben(weg);
  }

  // vergessen ohne K0 (der alte Worker geht ohnehin). Zurück: was K6 nicht retten muss – alles Nicht-Übernommene
  // ohne Sitzung. Von einer Sitzung gehaltene Einträge (neustarten() mitten im Lauf) bleiben samt Handle im Cache; K6
  // rettet sie, weil der Aufrufer belegte Handles lebend nennt (aufraeumen). Läuft noch ein Bau, bleiben auch die
  // übrigen eigenen Handles ungenannt – welche davon seine Zwischenstände sind, weiß nur der Bau.
  vergessen(): Handle[] {
    const laeuft = [...this.eintraege.values()].some((e) => e.handle === undefined);
    const weg = new Set(laeuft ? [] : this.eigene);
    for (const [s, e] of this.eintraege) {
      const h = e.handle;
      if (e.zaehler > 0) {
        if (h !== undefined) weg.delete(h); // gehalten: bleibt
        continue;
      }
      this.eintraege.delete(s);
      if (h === undefined) continue; // läuft noch: gibt sich nach dem Bau selbst frei (siehe eintrag)
      if (e.uebernommen) {
        weg.delete(h);
        this.eigene.delete(h);
      } else weg.add(h);
    }
    for (const h of weg) this.eigene.delete(h);
    if (!this.eintraege.size) {
      this.eigene.clear();
      caches.delete(this);
    }
    return [...weg];
  }
}

// Teil-Cache eines Befehlslaufs: belegt über k.belegen, schützt die Szene des Laufs, leert sich am Laufende
export function werkzeugbauFuer(k: Kontext, o: { grenze?: number } = {}): Werkzeugbau {
  const wb = new Werkzeugbau(k.kern, {
    signal: k.signal,
    belegen: (h) => k.belegen(h),
    loesen: (h) => k.freigeben(h),
    lebend: () => handlesVon(k.zustand().szene),
    grenze: o.grenze,
  });
  k.amEnde(() => void wb.leeren().catch(() => {}));
  return wb;
}

// Verdrängte Ergebnisse eines Laufs (Vorschau überholt, Esc): Belegung lösen und nach der Eigentumsregel freigeben
export function verdraengtFreigeben(k: Kontext, handles: Iterable<Handle>): Promise<Handle[]> {
  const hs = [...handles];
  for (const h of hs) k.freigeben(h);
  return sicherFreigeben(k.kern, hs, { lebend: handlesVon(k.zustand().szene) }).catch(() => []);
}

// ── Überstand-Prüfer (rein) ───────────────────────────────────────────────────────────────────

export interface KoerperEbene {
  punkt: Vec3; // ein Punkt der Fläche
  normale: Vec3; // nach außen
}
export interface UeberstandBefund {
  art: "deckungsgleich" | "tangential" | "ueberstand";
  text: string;
  ebene: number; // Index in `ebenen`
  ist?: number;
  soll?: number;
}
export interface UeberstandOptionen {
  art?: "abziehen" | "anbau"; // abziehen: Austritt ≥ austritt; anbau: ≥ versenkt im Körper
  austritt?: number; // Standard 0,5
  versenkt?: number; // Standard 0,01
  toleranz?: number; // Standard 1e-6
}

// Achse, Länge und Querschnitt eines Werkzeugs, soweit es ein gerades Prisma/Zylinder/Kegel ist
function achsform(w: Werkzeug): { basis: Vec3; achse: Vec3; hoehe: number; quer: (n: Vec3) => { max: number; min: number; ecken: number[] | null } } | null {
  // Rund: der Mantel reicht quer zur Achse r weit; Vieleck: Abstände der Ecken (Seitenkanten) längs n
  const rund = (r: number) => () => ({ max: r, min: -r, ecken: null });
  const vieleck = (pkte: Vec3[], basis: Vec3) => (n: Vec3) => {
    const d = pkte.map((p) => punkt(minus(p, basis), n));
    return { max: Math.max(...d), min: Math.min(...d), ecken: d };
  };
  switch (w.art) {
    case "zylinder":
      return { basis: w.basis, achse: einheit(w.achse), hoehe: w.hoehe, quer: rund(w.radius) };
    case "kegel":
      return { basis: w.basis, achse: einheit(w.achse), hoehe: w.hoehe, quer: rund(Math.max(w.radius1, w.radius2)) };
    case "prisma":
      return { basis: w.punkte[0], achse: einheit(w.richtung), hoehe: w.hoehe, quer: vieleck(w.punkte, w.punkte[0]) };
    case "tropfen":
      return { basis: w.ebene.ursprung, achse: einheit(w.richtung), hoehe: w.hoehe, quer: vieleck(w.punkte, w.ebene.ursprung) };
    case "achteck":
      return { basis: w.basis, achse: einheit(w.achse), hoehe: w.hoehe, quer: vieleck(achteckPunkte(w), w.basis) };
    case "quader": {
      const e = w.ecke, g = w.groesse;
      const pk: Vec3[] = [e, [e[0] + g[0], e[1], e[2]], [e[0] + g[0], e[1] + g[1], e[2]], [e[0], e[1] + g[1], e[2]]];
      return { basis: e, achse: [0, 0, 1], hoehe: g[2], quer: vieleck(pk, e) };
    }
    default:
      return null; // rundquader, umriss, drehprofil: nur über den Kern prüfbar
  }
}

// Befunde gegen die ebenen Flächen eines Körpers (leer = in Ordnung):
// - Endflächen (quer zur Achse) deckungsgleich mit einer parallelen Körperfläche → „deckungsgleich“
// - tritt das Werkzeug durch eine Körperfläche aus: Überstand außen ≥ austritt (abziehen) bzw. ≥ versenkt innen (anbau)
// - Mantel parallel zu einer Körperfläche: Zylinder/Kegel berührt sie → „tangential“, eine Prisma-Kante liegt in ihr →
//   „deckungsgleich“
export function ueberstandPruefen(w: Werkzeug, ebenen: readonly KoerperEbene[], o: UeberstandOptionen = {}): UeberstandBefund[] {
  const f = achsform(w);
  if (!f) return [];
  const tol = o.toleranz ?? 1e-6, art = o.art ?? "abziehen";
  const aus: UeberstandBefund[] = [];
  const ende = plus(f.basis, mal(f.achse, f.hoehe));
  ebenen.forEach((e, i) => {
    const n = einheit(e.normale);
    const c = punkt(n, f.achse);
    if (Math.abs(Math.abs(c) - 1) <= 1e-9) {
      const s0 = punkt(minus(f.basis, e.punkt), n), s1 = punkt(minus(ende, e.punkt), n);
      if (Math.abs(s0) <= tol || Math.abs(s1) <= tol) aus.push({ art: "deckungsgleich", text: tr`Endfläche des Werkzeugs liegt in Körperfläche ${i}`, ebene: i });
      else if (s0 * s1 < 0) {
        if (art === "abziehen") {
          const ueber = Math.max(s0, s1);
          const soll = o.austritt ?? 0.5;
          if (ueber < soll - tol) aus.push({ art: "ueberstand", text: tr`Austritt durch Fläche ${i} nur ${ueber} mm (soll ${soll})`, ebene: i, ist: ueber, soll });
        } else {
          const tief = -Math.min(s0, s1);
          const soll = o.versenkt ?? 0.01;
          if (tief < soll - tol) aus.push({ art: "ueberstand", text: tr`Anbau an Fläche ${i} nur ${tief} mm versenkt (soll ${soll})`, ebene: i, ist: tief, soll });
        }
      }
    } else if (Math.abs(c) <= 1e-9) {
      const q = f.quer(n);
      const mitte = punkt(minus(f.basis, e.punkt), n);
      if (q.ecken === null) {
        if (Math.abs(mitte + q.max) <= tol || Math.abs(mitte + q.min) <= tol) aus.push({ art: "tangential", text: tr`Mantel berührt Körperfläche ${i}`, ebene: i });
      } else if (q.ecken.some((d) => Math.abs(mitte + d) <= tol)) aus.push({ art: "deckungsgleich", text: tr`Werkzeugkante liegt in Körperfläche ${i}`, ebene: i });
    }
  });
  return aus;
}

// Ebenen eines achsparallelen Quaders (min, max) mit Normalen nach außen – für ueberstandPruefen
export function quaderEbenen(min: Vec3, max: Vec3): KoerperEbene[] {
  return [
    { punkt: min, normale: [-1, 0, 0] },
    { punkt: max, normale: [1, 0, 0] },
    { punkt: min, normale: [0, -1, 0] },
    { punkt: max, normale: [0, 1, 0] },
    { punkt: min, normale: [0, 0, -1] },
    { punkt: max, normale: [0, 0, 1] },
  ];
}
