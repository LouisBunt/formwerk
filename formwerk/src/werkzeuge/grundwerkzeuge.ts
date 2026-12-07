import { rollenLesen } from "../szene/rollen.ts";
import { infoVon } from "../app/infos.ts";
import * as G from "../skizze/geom2d.ts";
import { elementeLoeschen, inSkizzeUebernehmen, type SkizzenZiel, zielFuer } from "../skizze/modus.ts";
import { kreisZeichnen, type PolySegment, polylinieZeichnen, rechteckZeichnen, uvVon } from "../skizze/skizze.ts";
import { type FangHinweis, fangHinweis } from "../skizze/bedingungen.ts";
// Grundwerkzeuge: Rechteck, Kreis, Quader, Hochziehen (mit Auto-Boolean), Rundung, Fase,
// Verschieben, Löschen, Duplizieren, Rückgängig/Wiederholen. Jedes Werkzeug ist ein Befehl im Rahmen
// (befehle/rahmen.ts): es fragt nach Punkten oder Zahlen, zeigt Vorschauen und übernimmt genau einen Schritt.
// Boolean, Auto-Boolean, Rundung und Fase machen ihr Ziel flach (merkmale.ts),
// Flächenfarben und Maße folgen den Tags; Duplizieren gibt kopierten Sätzen eine neue Satz-Id (nachDuplizieren des Erzeuger-Rahmens).

import { blickRichtung, hilfslinien, konstruktionsEbene, vorschauErsetzt, vorschauKoerper, vorschauMatrix, zugAnzeige } from "../app/hilfen.ts";
import { ebeneJetzt } from "../app/ebenen.ts";
import { type Region, regionenAktuell } from "../app/regionen.ts";
import { rueckgaengig, wiederholen } from "../app/zustand.ts";
import { type Kontext, meldung, type Punkt, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, direktSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import { nachDuplizieren } from "../erzeuger/satz.ts";
import { erzeugerAusfuehrung } from "../erzeuger/ablauf.ts";
import { grundkoerperAnmelden, grundRahmen, KUGEL, KUGEL_BEFEHL, MASS_MAX, QUADER, QUADER_BEFEHL, ZYLINDER, ZYLINDER_BEFEHL } from "../erzeuger/grundkoerper.ts";
import type { BeliebigerErzeuger, Parameter } from "../erzeuger/typen.ts";
import type { BooleanArt, Ebene, FlaechenInfo, Handle, KoerperErgebnis, Matrix4, TagHistorie, Vec3 } from "../kern2/protokoll.ts";
import { anordnung } from "../app/ui/leisten.ts";
import { einstellungen, vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { AUF_FLAECHE, KoerperCache } from "./bohrung-ort.ts";
import { aehnlichkeit, starrInvers } from "./bohrgeometrie.ts";
import { koerpermassAnmelden } from "./koerpermass.ts";
import { messen } from "./messen.ts";
import { pushpullAnmelden } from "./pushpull.ts";
import { masseAnmelden } from "./masse.ts";
import { kantenWert } from "./kantengriff.ts";
import { werkzeugbauFuer } from "./werkzeugbau.ts";
import { gruppenMitglieder, LEERE_AUSWAHL, mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { sperrePruefen } from "../szene/sperre.ts";
import { loeschHinweis } from "../rezepte/zugriff.ts";
import { anwenden, aufEbene, aufEbeneProjizieren, ausEbene, einheit, EINS, kreuz, laenge, mal, matMal, minus, plus, punkt, verschiebung } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { BOOLEAN_NAMEN, booleanSzene, booleanWahl, booleanWelt, ergebnisPruefen, weltMitHistorie } from "./verbinden.ts";
import { gebiet, komma, tr } from "../sprache/sprache.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;

const basis = { platzierung: EINS, sichtbar: true, gesperrt: false };
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
// Werkstatt, Werkbank und Klassisch behalten ihre Wörter (Zeichenebene, Region, Boolean), „Geführt“ sagt es in
// Alltagssprache (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache
// liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  ebeneZ: (z: string, wohin: string) => tr`Zeichenebene auf Z = ${z} ${wohin}`,
  ebeneVersetzt: (d: string) => tr`Zeichenebene um ${d} mm versetzt`,
  region: tr("Region zum Hochziehen anklicken"),
  keinZiel: tr("Kein berührender Zielkörper für den Boolean"),
  kanteWaehlen: tr("Erst Kanten auswählen (Taste 3 = Kanten-Modus)"), // dort heißt der Chip „Kante 3“
} as const;

function nummeriert(z: Zustand, name: string) {
  let n = 1;
  const namen = new Set([...z.szene.objekte.values()].map((o) => o.name));
  while (namen.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

function koerperObjekt(z: Zustand, handle: Handle, name: string, erzeuger?: Koerper["erzeuger"]): Koerper {
  return { ...basis, id: neueId(), name: nummeriert(z, name), art: "koerper", handle, druckbar: true, flaechenFarben: [], erzeuger };
}

const nurDiese = (ids: string[]) => ({ objekte: ids, teile: [] });

// Hilfslinien gehören dem Befehl: beim Ende (auch Abbruch) verschwinden sie
function linienZeigen(k: Kontext) {
  k.amEnde(() => (hilfslinien.value = []));
  return (l: Vec3[][]) => (hilfslinien.value = l);
}

function rechteckEcken(e: Ebene, a: Vec3, b: Vec3): Vec3[] {
  const [u0, v0] = aufEbene(e, a);
  const [u1, v1] = aufEbene(e, b);
  return [ausEbene(e, u0, v0), ausEbene(e, u1, v0), ausEbene(e, u1, v1), ausEbene(e, u0, v1)];
}

function kreisPunkte(e: Ebene, m: Vec3, r: number, n = 64): Vec3[] {
  const [u, v] = aufEbene(e, m);
  return Array.from({ length: n + 1 }, (_, i) => ausEbene(e, u + r * Math.cos((i / n) * 2 * Math.PI), v + r * Math.sin((i / n) * 2 * Math.PI)));
}

// ── Bezug Ecke | Mitte ─────────────────────────────────────────────────────────────────────────────
// Quader und Rechteck: Wahlgruppe „Bezug“ (Taste M) – bei Mitte ist der erste Punkt die Mitte der Grundfläche, die
// Gegenecke wirkt symmetrisch, getippte Breite ⇥ Tiefe gilt zentriert. Gemerkt je Befehl (Oberfläche); per Fern gilt
// ohne Angabe „Ecke“ und nichts wird gemerkt – ein Skript hängt so nie an der letzten Wahl des Nutzers.
type Bezug = "ecke" | "mitte";
interface BezugWahl {
  wert: Bezug;
  gruppe(): WahlGruppe;
  setzen(w: string): void;
}
function bezugWahl(k: Kontext, befehlId: string): BezugWahl {
  const gemerkt = k.quelle === "nutzer" ? vorgabenLesen(befehlId).bezug : undefined;
  const b: BezugWahl = {
    wert: gemerkt === "mitte" ? "mitte" : "ecke",
    gruppe: () => ({
      id: "bezug",
      name: tr("Bezug"),
      taste: "m",
      optionen: [
        { wert: "ecke", name: tr("Ecke"), an: b.wert === "ecke", hinweis: tr("Erster Punkt = eine Ecke der Grundfläche") },
        { wert: "mitte", name: tr("Mitte"), an: b.wert === "mitte", hinweis: tr("Erster Punkt = Mitte der Grundfläche, die Gegenecke wirkt symmetrisch") },
      ],
    }),
    setzen(w) {
      b.wert = w === "mitte" ? "mitte" : "ecke";
      if (k.quelle === "nutzer") vorgabenMerken(befehlId, { bezug: b.wert });
    },
  };
  return b;
}

// Rechteck in der Ebene aus erstem Punkt a und Gegenecke b: bei Mitte ist a die Mitte (b − a gespiegelt)
function rechteckAus(e: Ebene, a: Vec3, b: Vec3, bezug: Bezug): [Vec3, Vec3] {
  if (bezug === "ecke") return [a, b];
  const [u, v] = aufEbene(e, a);
  const [ub, vb] = aufEbene(e, b);
  return [ausEbene(e, 2 * u - ub, 2 * v - vb), b];
}

export const massBegrenzen = (v: number, max = MASS_MAX): number => (v < 0 ? -Math.min(-v, max) : Math.min(v, max));

// Zweite Ecke: Klick oder „Breite ⇥ Tiefe ⏎“ (Richtung folgt der letzten Mausbewegung; bei Mitte zentriert). Liefert
// die beiden Gegenecken des Rechtecks in der Ebene. Ein Klick, der kein Rechteck ergibt (Doppelklick auf dieselbe Stelle),
// zählt nicht: der Befehl sagt es und fragt weiter. `danach`: Felder, nach denen der Befehl gleich danach fragt (Quader:
// Höhe) – „40 20 15“ füllt sie mit (k.frage mit `danach`). Der Zylinder kündigt nach dem Radius genauso die Höhe an („5 20“).
export const GEGENECKE_DIESELBE = tr("Das war dieselbe Stelle wie die erste Ecke – klick die Gegenecke woanders hin oder tipp Breite und Tiefe");
export const GEGENECKE_AUF_LINIE = tr("So wird das Rechteck nur ein Strich – klick die Gegenecke schräg daneben oder tipp Breite und Tiefe");
async function zweiteEcke(k: Kontext, e: Ebene, a: Vec3, hinweis: string, zeigen: (l: Vec3[][]) => void, bezug?: BezugWahl, danach?: string[], maxMass?: number, formelnOut?: Record<string, string>): Promise<[Vec3, Vec3]> {
  let richtung: [number, number] = [1, 1];
  const art = () => bezug?.wert ?? "ecke";
  const begrenzt = (b: Vec3): Vec3 => {
    if (!maxMass) return b;
    const [u0, v0] = aufEbene(e, a), [u1, v1] = aufEbene(e, b);
    const grenze = art() === "mitte" ? maxMass / 2 : maxMass;
    return ausEbene(e, u0 + massBegrenzen(u1 - u0, grenze), v0 + massBegrenzen(v1 - v0, grenze));
  };
  const getippt = (w: readonly (number | null)[]): [Vec3, Vec3] => {
    const [u, v] = aufEbene(e, a);
    const breite = w[0] ?? 0, tiefe = w[1] ?? w[0] ?? 0; // nur eine Zahl → Quadrat
    if (art() === "mitte") return [ausEbene(e, u - breite / 2, v - tiefe / 2), ausEbene(e, u + breite / 2, v + tiefe / 2)];
    return [a, ausEbene(e, u + richtung[0] * breite, v + richtung[1] * tiefe)];
  };
  const zeichnen = ([p, q]: [Vec3, Vec3]) => zeigen([[...rechteckEcken(e, p, q), rechteckEcken(e, p, q)[0]]]);
  for (;;) {
    const r = await k.frage({
      hinweis: art() === "mitte" ? tr`${hinweis} (von der Mitte aus)` : hinweis,
      punkt: true,
      felder: [{ id: "Breite", name: tr("Breite"), einheit: "mm" }, { id: "Tiefe", name: tr("Tiefe"), einheit: "mm" }],
      fertigErlaubt: false,
      basis: a,
      zeichenEbene: e,
      basisHilfslinien: false, // auf der Linie durch die erste Ecke hätte das Rechteck keine Fläche
      ...(bezug && { gruppen: [bezug.gruppe()] }),
      beiBewegung: (p) => {
        const b = begrenzt(aufEbeneProjizieren(e, p.p));
        const [du, dv] = aufEbene(e, b).map((x, i) => x - aufEbene(e, a)[i]);
        richtung = [du < 0 ? -1 : 1, dv < 0 ? -1 : 1];
        zeichnen(rechteckAus(e, a, b, art()));
      },
      beiEingabe: (w) => zeichnen(getippt(w)),
    }, danach && { danach });
    if (r.art === "wahl" && bezug && r.gruppe === "bezug") {
      bezug.setzen(r.wert);
      continue;
    }
    if (r.art === "punkt") {
      const [p, q] = rechteckAus(e, a, begrenzt(aufEbeneProjizieren(e, r.punkt.p)), art());
      const [u0, v0] = aufEbene(e, p), [u1, v1] = aufEbene(e, q);
      const [du, dv] = [Math.abs(u1 - u0) < 1e-6, Math.abs(v1 - v0) < 1e-6];
      if (du || dv) {
        k.ablehnen(du && dv ? GEGENECKE_DIESELBE : GEGENECKE_AUF_LINIE);
        continue;
      }
      return [p, q];
    }
    if (r.art !== "werte") throw fehler(tr("Zweite Ecke fehlt"));
    if (formelnOut && r.formeln) {
      if (r.formeln[0]) formelnOut.breite = r.formeln[0];
      if (r.formeln[1]) formelnOut.tiefe = r.formeln[1];
      else if (r.werte[1] === undefined && r.formeln[0]) formelnOut.tiefe = r.formeln[0];
    }
    return getippt(r.werte);
  }
}

// Ebene einer getroffenen ebenen Körperfläche (Weltkoordinaten) – dort wird dann gezeichnet (Plasticity). Eine
// Konstruktionsebene gilt wie eine ebene Fläche, mit IHREM Ursprung (das Raster läuft in ihren Koordinaten).
async function flaechenEbene(k: Kontext, objekt?: string, tag?: number, treffer?: Vec3): Promise<Ebene | null> {
  const o = objekt ? k.zustand().szene.objekte.get(objekt) : undefined;
  if (o?.art === "ebene") return ebeneJetzt(o.id) ?? o.ebene;
  if (o?.art === "skizze") return o.ebene; // Klick auf ein Skizzenelement: in ihrer Ebene weiter
  if (o?.art !== "koerper" || tag === undefined) return null;
  const f = (await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal })).flaechen.find((x) => x.tag === tag);
  return f ? ebeneAusFlaeche(o.platzierung, f, treffer) : null;
}

// Zeichenebene auf einer ebenen Fläche (lokale Info) eines platzierten Körpers
function ebeneAusFlaeche(m: Matrix4, f: FlaechenInfo, treffer?: Vec3): Ebene | null {
  if (f.typ !== "eben" || !f.ebene) return null;
  const n = einheit(minus(anwenden(m, f.ebene.normale), anwenden(m, [0, 0, 0])));
  // x-Achse möglichst entlang Welt-X (sonst Welt-Y), damit „Breite ⇥ Tiefe“ wie auf dem Boden wirkt
  const welt: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const x = einheit(minus(welt, mal(n, punkt(welt, n))));
  return { ursprung: treffer ?? anwenden(m, f.ebene.ursprung), normale: n, xRichtung: x };
}

const zahlText = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 }).replace("-", "−");

// Startpunkt neben der Zeichenebene (getippt per Fern – Mausklicks liegen immer auf Ebene oder Fläche): nicht
// mehr still projizieren. 1. eine ebene Fläche eines sichtbaren Körpers durch den Punkt (± 0,001 mm, Suche wie die
// Bohrung) → auf ihr zeichnen; 2. sonst eine Ebene parallel zur Zeichenebene durch den Punkt, mit Warnung.
// Liegt der Punkt auf mehreren Flächen (Kante, Ecke), gewinnt die, deren Normale am meisten wie die Zeichenebene zeigt
// (auf der Ecke eines Quaders also die Oberseite, nicht die Wand).
async function ebeneAmPunkt(k: Kontext, e0: Ebene, p: Vec3): Promise<Ebene> {
  const n = einheit(e0.normale);
  const cache = new KoerperCache(k);
  let beste: { e: Ebene; d: number } | null = null;
  // 1.1: erst die gemerkten Hüllen (ohne Kern), volle Info und `messen` nur für die Kandidaten
  for (const o of k.zustand().szene.objekte.values()) {
    if (o.art !== "koerper" || !o.sichtbar) continue;
    const inv = starrInvers(o.platzierung);
    if (!inv) continue;
    const s = aehnlichkeit(inv)!.s;
    const pL = anwenden(inv, p);
    if (await cache.ausserhalb(o.handle, pL, AUF_FLAECHE * s)) continue;
    const info = await cache.info(o.handle);
    for (const f of info.flaechen) {
      if (f.typ !== "eben" || !f.ebene || Math.abs(punkt(minus(pL, f.ebene.ursprung), f.ebene.normale)) > AUF_FLAECHE * s) continue;
      const m = await k.kern.anfrage("messen", { a: { punkt: pL }, b: { handle: o.handle, tag: f.tag } }, { signal: k.signal });
      if (m.abstand > AUF_FLAECHE * s) continue;
      const e = ebeneAusFlaeche(o.platzierung, f, p);
      const d = e ? punkt(einheit(e.normale), n) : -Infinity;
      if (e && (!beste || d > beste.d + 1e-9)) beste = { e, d };
    }
  }
  if (beste) return beste.e;
  const d = punkt(minus(p, e0.ursprung), n);
  const zAchse = Math.abs(Math.abs(n[2]) - 1) < 1e-9;
  meldung.value = {
    text: inGefuehrt()
      ? zAchse ? tr`Zeichenfläche auf Z = ${zahlText(p[2])} ${d * n[2] > 0 ? "angehoben" : "abgesenkt"}` : tr`Zeichenfläche um ${zahlText(d)} mm versetzt`
      : zAchse ? WERKSTATT_TEXTE.ebeneZ(zahlText(p[2]), d * n[2] > 0 ? "angehoben" : "abgesenkt") : WERKSTATT_TEXTE.ebeneVersetzt(zahlText(d)),
    art: "warnung",
  };
  return { ursprung: plus(e0.ursprung, mal(n, d)), normale: e0.normale, xRichtung: e0.xRichtung };
}

// Erster Punkt eines Skizzenwerkzeugs mit eigener Wahlgruppe (Bogen-Art) – Ebene, Ziel-Skizze und Treffer
export interface StartWahl {
  hinweis(): string;
  gruppen(): WahlGruppe[];
  wahl(gruppe: string, wert: string): void;
}
export async function skizzenStart(k: Kontext, w: StartWahl): Promise<{ p: Vec3; e: Ebene; ziel: SkizzenZiel; punkt?: Punkt }> {
  return ersterPunkt(k, konstruktionsEbene.peek(), w.hinweis(), undefined, true, w);
}

// Zeichenebene für den Rest des Befehls (Konstruktionsebene vorübergehend dorthin, danach zurück)
function zeichenEbeneSetzen(k: Kontext, e0: Ebene, e: Ebene): Ebene {
  if (e === e0) return e;
  const vorher = konstruktionsEbene.peek();
  konstruktionsEbene.value = e;
  k.amEnde(() => (konstruktionsEbene.value = vorher));
  return e;
}

// Hinweis für den ersten Punkt, wenn er die Mitte statt einer Ecke ist (Wahlgruppe Ecke | Mitte)
function mitteHinweis(h: string): string {
  if (h === tr("Erste Ecke der Grundfläche setzen")) return tr("Mitte der Grundfläche setzen"); // sprache: fest (Vergleich mit dem übersetzten Text)
  if (h === tr("Erste Ecke setzen – oder X ⇥ Y tippen")) return tr("Mitte der Grundfläche setzen – oder X ⇥ Y tippen"); // sprache: fest (Vergleich mit dem übersetzten Text)
  return h.replace(/^Erste Ecke der Grundfläche|^Erste Ecke/, "Mitte der Grundfläche"); // sprache: fest
}

// Erster Punkt eines Zeichenbefehls. Trifft der Klick eine ebene Körperfläche, wird für den Rest des Befehls auf
// ihr gezeichnet (Konstruktionsebene vorübergehend dorthin, danach zurück). `bezug`: Wahlgruppe Ecke | Mitte.
// `skizze` (Zeichenwerkzeuge): die Ziel-Skizze bestimmen – ihr Rahmen gilt dann als Zeichenebene `e`.
async function ersterPunkt(k: Kontext, e0: Ebene, hinweis: string, bezug?: BezugWahl, skizze?: false): Promise<{ p: Vec3; e: Ebene }>;
async function ersterPunkt(k: Kontext, e0: Ebene, hinweis: string, bezug: BezugWahl | undefined, skizze: true, extra?: StartWahl): Promise<{ p: Vec3; e: Ebene; ziel: SkizzenZiel; punkt?: Punkt }>;
async function ersterPunkt(k: Kontext, e0: Ebene, hinweis: string, bezug?: BezugWahl, skizze = false, extra?: StartWahl): Promise<{ p: Vec3; e: Ebene; ziel?: SkizzenZiel; punkt?: Punkt }> {
  for (;;) {
    const gruppen = [...(bezug ? [bezug.gruppe()] : []), ...(extra?.gruppen() ?? [])];
    const h = extra?.hinweis() ?? hinweis;
    const r = await k.frage({
      hinweis: bezug?.wert === "mitte" ? mitteHinweis(h) : h,
      punkt: true,
      felder: [{ name: "X", einheit: "mm" }, { name: "Y", einheit: "mm", leer: 0 }],
      fertigErlaubt: false,
      zeichenEbene: e0,
      ...(gruppen.length && { gruppen }),
    });
    if (r.art === "wahl" && bezug && r.gruppe === "bezug") {
      bezug.setzen(r.wert);
      continue;
    }
    if (r.art === "wahl" && extra) {
      extra.wahl(r.gruppe ?? "", r.wert);
      continue;
    }
    if (r.art === "werte") {
      const p = ausEbene(e0, r.werte[0], r.werte[1] ?? 0);
      if (!skizze) return { p, e: e0 };
      const ziel = zielFuer(k.zustand().szene, e0);
      return { p: aufEbeneProjizieren(ziel.ebene, p), e: zeichenEbeneSetzen(k, e0, ziel.ebene), ziel };
    }
    if (r.art !== "punkt") throw fehler(tr("Punkt fehlt"));
    const paramOhneAuf =
      k.parameter !== undefined &&
      typeof k.parameter === "object" &&
      k.parameter !== null &&
      (k.parameter as { auf?: unknown }).auf === undefined;
    let e = paramOhneAuf ? null : await flaechenEbene(k, r.punkt.objekt, r.punkt.tag, r.punkt.p);
    if (!e && !paramOhneAuf && k.quelle === "fern" && Math.abs(punkt(minus(r.punkt.p, e0.ursprung), einheit(e0.normale))) > 1e-6) e = await ebeneAmPunkt(k, e0, r.punkt.p);
    if (!e && paramOhneAuf && Math.abs(punkt(minus(r.punkt.p, e0.ursprung), einheit(e0.normale))) > 1e-6) e = { ...e0, ursprung: r.punkt.p };
    e ??= e0;
    if (skizze) {
      // Skizze der Ebene: Bezug aus dem Treffer, Rahmen der Skizze; die Kern-Info des Körpers für das
      // Nachführen vorab holen (sonst bliebe die Skizze beim ersten Verschieben stehen)
      const o = r.punkt.objekt ? k.zustand().szene.objekte.get(r.punkt.objekt) : undefined;
      if (o?.art === "koerper") await infoVon(o.handle).catch(() => undefined);
      const ziel = zielFuer(k.zustand().szene, e, e !== e0 || o?.art === "skizze" ? r.punkt : undefined);
      return { p: aufEbeneProjizieren(ziel.ebene, r.punkt.p), e: zeichenEbeneSetzen(k, e0, ziel.ebene), ziel, punkt: r.punkt };
    }
    if (e !== e0) {
      const vorher = konstruktionsEbene.peek();
      konstruktionsEbene.value = e;
      k.amEnde(() => (konstruktionsEbene.value = vorher));
    }
    return { p: aufEbeneProjizieren(e, r.punkt.p), e };
  }
}

// ── Kurven ─────────────────────────────────────────────────────────────────
async function rechteck(k: Kontext) {
  const zeigen = linienZeigen(k);
  const bezug = bezugWahl(k, "kurven.rechteck");
  const { p: a, e, ziel, punkt: p0 } = await ersterPunkt(k, konstruktionsEbene.peek(), tr("Erste Ecke setzen – oder X ⇥ Y tippen"), bezug, true);
  const [p, q] = await zweiteEcke(k, e, a, tr("Gegenecke setzen – oder Breite ⇥ Tiefe tippen"), zeigen, bezug);
  const [u0, v0] = aufEbene(e, p), [u1, v1] = aufEbene(e, q);
  if (Math.abs(u1 - u0) < 1e-6 || Math.abs(v1 - v0) < 1e-6) throw fehler(tr("Das Rechteck hat keine Fläche"));
  // in die Skizze der Ebene – 4 Linien mit geteilten Ecken, automatisch waagrecht ×2 und senkrecht ×2
  inSkizzeUebernehmen(k, ziel, tr("Rechteck"), (m) => rechteckZeichnen(m, [u0, v0], [u1, v1]), ziel && p0 ? [fangHinweis(p0, (q) => uvVon(ziel.ebene, q), uvVon(ziel.ebene, a))] : []);
}

async function kreis(k: Kontext) {
  const zeigen = linienZeigen(k);
  const { p: m, e, ziel } = await ersterPunkt(k, konstruktionsEbene.peek(), tr("Mittelpunkt setzen – oder X ⇥ Y tippen"), undefined, true);
  const r = await k.frage({
    hinweis: tr("Radius ziehen – oder Radius tippen"),
    punkt: true,
    felder: [{ id: "Radius", name: tr("Radius"), einheit: "mm" }],
    fertigErlaubt: false,
    basis: m,
    zeichenEbene: e,
    beiBewegung: (p) => zeigen([kreisPunkte(e, m, laenge(minus(aufEbeneProjizieren(e, p.p), m)))]),
    beiEingabe: (w) => w[0] && w[0] > 0 && zeigen([kreisPunkte(e, m, w[0])]),
  });
  const radius = r.art === "punkt" ? laenge(minus(aufEbeneProjizieren(e, r.punkt.p), m)) : r.art === "werte" ? r.werte[0] : 0;
  if (!(radius > 1e-6)) throw fehler(tr("Der Radius muss größer als 0 sein"));
  inSkizzeUebernehmen(k, ziel, tr("Kreis"), (sk) => kreisZeichnen(sk, aufEbene(e, m), radius));
}

// Polylinie: Punkte klicken (oder Länge tippen in Mausrichtung), Enter beendet offen, Klick auf den Start schließt.
// `a` schaltet das nächste Segment auf einen tangentialen Bogen (und wieder zurück); Linien und Bögen teilen
// ihre Punkte in der Skizze.
async function polylinie(k: Kontext) {
  const zeigen = linienZeigen(k);
  const start = await ersterPunkt(k, konstruktionsEbene.peek(), tr("Startpunkt setzen – oder X ⇥ Y tippen"), undefined, true);
  const e = start.e;
  const uv = (p: Vec3) => aufEbene(e, p);
  const anfang = uv(start.p);
  const segmente: PolySegment[] = [];
  const hinweise: FangHinweis[] = start.punkt && start.ziel ? [fangHinweis(start.punkt, (q) => uvVon(start.ziel!.ebene, q), anfang)] : [];
  let bogenArt = false;
  let richtung: Vec3 = e.xRichtung;
  const ende = (): readonly [number, number] => (segmente.length ? segmente[segmente.length - 1].nach : anfang);
  // Tangente am Ende des letzten Segments (Laufrichtung), null am Anfang
  const tangente = (): G.P2 | null => {
    const s0 = segmente[segmente.length - 1];
    if (!s0) return null;
    if (s0.art === "linie") {
      const v = segmente.length > 1 ? segmente[segmente.length - 2].nach : anfang;
      return G.tangenteAmEnde({ art: "linie", a: v, b: s0.nach }, "b");
    }
    return G.tangenteAmEnde(s0.bogen, s0.umgekehrt ? "a" : "b");
  };
  const bogenNach = (q: G.P2) => {
    const t = tangente();
    if (!t) return { fehler: tr("an einem Linienende beginnen") };
    return G.bogenTangential(ende(), t, q);
  };
  const weltLinie = (pts: readonly G.P2[]) => pts.map((p) => ausEbene(e, p[0], p[1]));
  const bild = (q?: G.P2) => {
    const l: Vec3[][] = [];
    let von: G.P2 = anfang;
    for (const sg of segmente) {
      l.push(weltLinie(sg.art === "linie" ? [von, sg.nach] : G.polylinie(sg.bogen)));
      von = sg.nach;
    }
    if (q) {
      const b = bogenArt ? bogenNach(q) : null;
      l.push(weltLinie(b && !G.istFehler(b) ? G.polylinie(b) : [von, q]));
    }
    zeigen(l);
  };
  const gruppe = (): WahlGruppe => ({
    id: "segment",
    name: tr("Segment"),
    taste: "a",
    optionen: [
      { wert: "linie", name: tr("Linie"), an: !bogenArt },
      { wert: "bogen", name: tr("Bogen"), an: bogenArt, hinweis: tr("Tangentialer Bogen am Ende des letzten Segments") },
    ],
  });
  for (;;) {
    const letzter = ausEbene(e, ...ende());
    const r = await k.frage({
      hinweis: bogenArt ? tr("Ende des tangentialen Bogens – a = wieder Linie") : segmente.length >= 2 ? tr("Nächster Punkt – Klick auf den Start schließt, Enter beendet offen, a = Bogen") : tr("Nächster Punkt – oder Länge tippen (in Mausrichtung), a = Bogen"),
      punkt: true,
      felder: [{ id: "Länge", name: tr("Länge"), einheit: "mm" }],
      fertigErlaubt: segmente.length >= 1,
      basis: letzter,
      zeichenEbene: e,
      gruppen: [gruppe()],
      beiBewegung: (p) => {
        const q = aufEbeneProjizieren(e, p.p);
        if (laenge(minus(q, letzter)) > 1e-9) richtung = einheit(minus(q, letzter));
        bild(uv(q));
      },
    });
    if (r.art === "fertig") break;
    if (r.art === "wahl") {
      if (r.gruppe === "segment") bogenArt = r.wert === "bogen" ? true : r.wert === "linie" ? false : !bogenArt;
      continue;
    }
    const q = r.art === "punkt" ? aufEbeneProjizieren(e, r.punkt.p) : r.art === "werte" ? plus(letzter, mal(richtung, r.werte[0])) : null;
    if (!q || laenge(minus(q, letzter)) < 1e-6) continue;
    if (r.art === "punkt") hinweise.push(fangHinweis(r.punkt, uv, uv(q)));
    const zu = segmente.length >= 2 && G.abstand(uv(q), anfang) < 1e-6;
    const nach = zu ? anfang : uv(q);
    if (bogenArt) {
      const b = bogenNach(nach);
      if (G.istFehler(b)) {
        k.ablehnen(b.fehler);
        continue;
      }
      segmente.push({ art: "bogen", nach, bogen: b, umgekehrt: b.umgekehrt });
    } else segmente.push({ art: "linie", nach });
    if (zu) break;
  }
  const geschlossen = segmente.length >= 2 && G.abstand(ende(), anfang) < 1e-6;
  if (!segmente.length) throw fehler(tr("Eine Polylinie braucht mindestens zwei Punkte"));
  inSkizzeUebernehmen(k, start.ziel, geschlossen ? tr("Polylinie (geschlossen)") : tr("Polylinie"), (m) => polylinieZeichnen(m, anfang, segmente, geschlossen), hinweise);
}

// ── Körper ─────────────────────────────────────────────────────────────────
async function hoeheFragen(k: Kontext, ursprung: Vec3, n: Vec3, vorschau: (h: number) => void, vorgabe?: number, formelOut?: { formel?: string }): Promise<number> {
  const r = await k.frage({
    hinweis: tr("Höhe ziehen – oder Höhe tippen (negativ = in die andere Richtung)"),
    punkt: true,
    felder: [{ id: "Höhe", name: tr("Höhe"), einheit: "mm", wert: vorgabe }],
    fertigErlaubt: vorgabe !== undefined,
    achse: { ursprung, richtung: n },
    beiBewegung: (p) => vorschau(massBegrenzen(punkt(minus(p.p, ursprung), n))),
    beiEingabe: (w) => w[0] !== null && w[0] !== 0 && vorschau(w[0]),
  });
  if (formelOut && r.art === "werte" && r.formeln?.[0]) formelOut.formel = r.formeln[0];
  const h = r.art === "punkt" ? massBegrenzen(punkt(minus(r.punkt.p, ursprung), n)) : r.art === "werte" ? r.werte[0] : (vorgabe ?? 0);
  if (!Number.isFinite(h) || Math.abs(h) < 1e-6) throw fehler(tr("Die Höhe darf nicht 0 sein"));
  return h;
}

// Grundkörper als Erzeuger übernehmen: Handle aus dem Bau des Erzeugers (lokal, Grundflächen-Mitte im Ursprung),
// Platzierung = Rahmen der Zeichenebene am Anker
async function grundkoerperUebernehmen(k: Kontext, def: BeliebigerErzeuger, p: Parameter, rahmen: Matrix4, formeln?: Readonly<Record<string, string>>) {
  const plan = await def.plan(p);
  if (!plan.ok) throw fehler(plan.fehler);
  const wb = werkzeugbauFuer(k);
  const sitzung = wb.sitzung();
  let handle: Handle;
  let bezuege: NonNullable<Koerper["erzeuger"]>["bezugsFlaechen"];
  try {
    const bau = await def.bauen(k.kern, plan.plan, { signal: k.signal, cache: sitzung, belegen: (h) => k.belegen(h) });
    handle = bau.teile[0].handle;
    bezuege = bau.teile[0].bezuege?.map((b) => ({ tag: b.tag, rolle: b.rolle, rahmen: b.rahmen }));
    sitzung.uebernehmen(new Set([handle]));
  } catch (e) {
    sitzung.abgeben();
    throw e;
  }
  const z = k.zustand();
  const formelEintraege = formeln && Object.keys(formeln).length > 0 ? { ...formeln } : undefined;
  // wie ein Neubau im Erzeuger-Ablauf: Bezugsrollen der Flächen mit (Ebenen und Merkmale folgen ihnen)
  const o: Koerper = { ...koerperObjekt(z, handle, def.name, { art: def.art, version: def.version, parameter: { ...p }, ...(formelEintraege && { formeln: formelEintraege }), ...(bezuege?.length && { bezugsFlaechen: bezuege }) }), platzierung: rahmen };
  o.rollen = rollenLesen(o);
  const grundInfo = await k.kern.anfrage("info", { handle }, { signal: k.signal });
  if (def.art === "kugel") o.rollen.push({ name: "kugel", tags: grundInfo.flaechen.map((f) => f.tag) });
  if (def.art === "zylinder") o.rollen.push({ name: "mantel", tags: grundInfo.flaechen.filter((f) => f.typ === "zylinder").map((f) => f.tag) });
  k.uebernehmen(def.name, { szene: mitObjekt(z.szene, o), auswahl: nurDiese([o.id]) });
}

// Ein Grundkörper-Befehl: von außen bearbeiten/setzen (Umschalt+E, Fern erzeuger.setzen) über den Erzeuger-Ablauf,
// sonst das Zeichnen
function grundBefehl(def: BeliebigerErzeuger, zeichnen: (k: Kontext) => Promise<void>) {
  const ablauf = erzeugerAusfuehrung(def);
  return (k: Kontext) => {
    const par = k.parameter as { setzen?: unknown; bearbeite?: unknown } | undefined;
    return par && (par.setzen !== undefined || par.bearbeite !== undefined) ? ablauf(k) : zeichnen(k);
  };
}

async function quader(k: Kontext) {
  const zeigen = linienZeigen(k);
  const bezug = bezugWahl(k, QUADER_BEFEHL);
  const formeln: Record<string, string> = {};
  const { p: a, e } = await ersterPunkt(k, konstruktionsEbene.peek(), tr("Erste Ecke der Grundfläche setzen"), bezug);
  const [p, q] = await zweiteEcke(k, e, a, tr("Gegenecke setzen – oder Breite ⇥ Tiefe tippen"), zeigen, bezug, [tr("Höhe")], MASS_MAX, formeln);
  const ecken = rechteckEcken(e, p, q);
  const [u0, v0] = aufEbene(e, ecken[0]), [u1, v1] = aufEbene(e, ecken[2]);
  const breite = Math.abs(u1 - u0), tiefe = Math.abs(v1 - v0);
  if (breite < 1e-6 || tiefe < 1e-6) throw fehler(tr("Die Grundfläche hat keine Fläche"));
  const grund = [...ecken, ecken[0]];
  const mitte = mal(plus(ecken[0], ecken[2]), 0.5);
  const hFormel: { formel?: string } = {};
  const hoehe = await hoeheFragen(k, mitte, e.normale, (h) => zeigen([grund, grund.map((x) => plus(x, mal(e.normale, h)))]), undefined, hFormel);
  if (hFormel.formel && hoehe > 0) formeln.hoehe = hFormel.formel;
  await grundkoerperUebernehmen(k, QUADER as unknown as BeliebigerErzeuger, { breite, tiefe, hoehe: Math.abs(hoehe) }, grundRahmen(e, mitte, hoehe), formeln);
}

async function zylinder(k: Kontext) {
  const zeigen = linienZeigen(k);
  const formeln: Record<string, string> = {};
  const { p: m, e } = await ersterPunkt(k, konstruktionsEbene.peek(), tr("Mittelpunkt der Grundfläche setzen"));
  const r = await k.frage({
    hinweis: tr("Radius ziehen – oder Radius tippen"),
    punkt: true,
    felder: [{ id: "Radius", name: tr("Radius"), einheit: "mm" }],
    fertigErlaubt: false,
    basis: m,
    zeichenEbene: e,
    beiBewegung: (p) => zeigen([kreisPunkte(e, m, Math.min(MASS_MAX, laenge(minus(aufEbeneProjizieren(e, p.p), m))))]),
    beiEingabe: (w) => w[0] && w[0] > 0 && zeigen([kreisPunkte(e, m, w[0])]),
  }, { danach: [tr("Höhe")] }); // „5 20“: die Höhe gleich mit
  if (r.art === "werte" && r.formeln?.[0]) formeln.radius = r.formeln[0];
  const radius = r.art === "punkt" ? Math.min(MASS_MAX, laenge(minus(aufEbeneProjizieren(e, r.punkt.p), m))) : r.art === "werte" ? r.werte[0] : 0;
  if (!(radius > 1e-6)) throw fehler(tr("Der Radius muss größer als 0 sein"));
  const kreis = kreisPunkte(e, m, radius);
  const hFormel: { formel?: string } = {};
  const hoehe = await hoeheFragen(k, m, e.normale, (h) => zeigen([kreis, kreis.map((p) => plus(p, mal(e.normale, h)))]), undefined, hFormel);
  if (hFormel.formel && hoehe > 0) formeln.hoehe = hFormel.formel;
  await grundkoerperUebernehmen(k, ZYLINDER as unknown as BeliebigerErzeuger, { radius, hoehe: Math.abs(hoehe) }, grundRahmen(e, m, hoehe), formeln);
}

async function kugel(k: Kontext) {
  const zeigen = linienZeigen(k);
  const formeln: Record<string, string> = {};
  const { p: m, e } = await ersterPunkt(k, konstruktionsEbene.peek(), tr("Mittelpunkt setzen"));
  const r = await k.frage({
    hinweis: tr("Radius ziehen – oder Radius tippen"),
    punkt: true,
    felder: [{ id: "Radius", name: tr("Radius"), einheit: "mm" }],
    fertigErlaubt: false,
    basis: m,
    zeichenEbene: e,
    beiBewegung: (p) => zeigen([kreisPunkte(e, m, Math.min(MASS_MAX, laenge(minus(aufEbeneProjizieren(e, p.p), m))))]),
  });
  if (r.art === "werte" && r.formeln?.[0]) formeln.radius = r.formeln[0];
  const radius = r.art === "punkt" ? Math.min(MASS_MAX, laenge(minus(aufEbeneProjizieren(e, r.punkt.p), m))) : r.art === "werte" ? r.werte[0] : 0;
  if (!(radius > 1e-6)) throw fehler(tr("Der Radius muss größer als 0 sein"));
  await grundkoerperUebernehmen(k, KUGEL as unknown as BeliebigerErzeuger, { radius }, grundRahmen(e, m), formeln);
}

// Boolean: erster gewählter Körper ist das Ziel, die übrigen die Werkzeuge. V/A/S wählt die Art,
// Enter bestätigt. Bausteine aus verbinden.ts (wie die Ein-Klick-Befehle).
async function boolesch(k: Kontext) {
  const z0 = k.zustand();
  // Netzkörper in der Auswahl: Boolean über manifold (netz.boolean, Ergebnis ist ein Netzkörper)
  const netzBool = befehl("netz.boolean")?.ausfuehren;
  if (netzBool && z0.auswahl.objekte.some((id) => z0.szene.objekte.get(id)?.art === "netz")) return netzBool(k);
  const w = booleanWahl(z0.szene, z0.auswahl.objekte);
  const { ziel, werkzeuge } = w;
  let art: BooleanArt = "vereinen";
  const namen = BOOLEAN_NAMEN;
  const welt = await booleanWelt(k, w);
  const v = new Vorschau<BooleanArt, KoerperErgebnis>(
    async (a) => {
      const r = await k.kern.anfrage("boolean", { art: a, ziel: welt.ziel.handle, werkzeuge: welt.werkzeuge }, { signal: k.signal });
      k.belegen(r.koerper);
      return r;
    },
    (r) => k.freigeben(r.koerper),
  );
  // Nach Enter wird das Ergebnis das neue Teil: was dann noch aus dem Kern kommt, wird nicht mehr als Vorschau gezeigt
  let uebernimmt = false;
  v.onAenderung = (s) => {
    if (!uebernimmt) vorschauKoerper.value = s.ergebnis?.koerper ?? null;
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    vorschauErsetzt.value = null;
  });
  vorschauErsetzt.value = ziel.id;
  for (;;) {
    v.setze(art);
    const r = await k.frage({
      hinweis: tr`${namen[art]}: „${ziel.name}“ mit ${werkzeuge.length} Körper${werkzeuge.length === 1 ? "" : "n"} – Enter übernimmt`,
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      wahl: (["vereinen", "abziehen", "schneiden"] as const).map((a) => ({ wert: a, name: namen[a], taste: { vereinen: "v", abziehen: "a", schneiden: "s" }[a], an: a === art })),
    });
    if (r.art === "wahl") {
      art = r.wert as BooleanArt;
      continue;
    }
    break;
  }
  uebernimmt = true;
  await v.untaetig();
  if (v.zustand.fehler && !v.passtZu(art)) throw v.zustand.fehler;
  const fertig = v.passtZu(art) ? v.uebernehmen()! : await k.kern.anfrage("boolean", { art, ziel: welt.ziel.handle, werkzeuge: welt.werkzeuge }, { signal: k.signal });
  k.belegen(fertig.koerper);
  const hinweise = await ergebnisPruefen(k, art, fertig.koerper);
  const neu = booleanSzene(k.zustand().szene, w, fertig, welt.ziel.historie);
  uebernehmenMitHinweisen(k, namen[art], { szene: neu.szene, auswahl: nurDiese([ziel.id]) }, [...hinweise, ...neu.hinweise]);
}

// Welche Region meint der Nutzer? Ausgewählte Region, sonst die (einzige) Region der ausgewählten Kurve, sonst Klick.
// Gibt es keine (nichts gezeichnet, nur offene Linien), endet der Befehl sofort mit einem Satz – sonst fragte er endlos
// nach einer Fläche, die es nicht gibt.
async function regionWaehlen(k: Kontext): Promise<Region> {
  const rs = await regionenAktuell();
  if (!rs.length) throw fehler(tr("Hochziehen geht nur mit einer geschlossenen Form – verbinde das Ende mit dem Anfang oder zeichne ein Rechteck."));
  const a = k.zustand().auswahl.objekte;
  const direkt = rs.filter((r) => a.includes(r.id));
  if (direkt.length === 1) return direkt[0];
  const ueberKurve = rs.filter((r) => r.kurven.some((id) => a.includes(id)));
  if (ueberKurve.length === 1) return ueberKurve[0];
  for (;;) {
    const r = await k.frage({ hinweis: inGefuehrt() ? tr("Gezeichnete Fläche zum Hochziehen anklicken") : WERKSTATT_TEXTE.region, punkt: true, felder: [], fertigErlaubt: false });
    const id = r.art === "punkt" ? r.punkt.objekt : undefined;
    const treffer = rs.find((x) => x.id === id);
    if (treffer) return treffer;
    // ein Punkt ohne Region-Id (Fern „@30,20,0“) nimmt die Region, in der er liegt
    if (r.art === "punkt" && k.quelle !== "nutzer") {
      for (const x of rs) {
        const d = await k.kern.anfrage("messen", { a: { handle: x.handle }, b: { punkt: r.punkt.p } }, { signal: k.signal });
        if (d.abstand <= 1e-6) return x;
      }
      // daneben: dieselbe Frage noch einmal (wie ein Klick ins Leere) – die nächste Antwort passt dann nicht
    }
  }
}

// Platzierte Körper für Booleans in Weltkoordinaten bringen (einbacken). Ergebnis gehört dem Befehl. Mit Historie
// (für Flächenfarben): weltMitHistorie in verbinden.ts.
export async function weltHandle(k: Kontext, o: Koerper): Promise<Handle> {
  return (await weltMitHistorie(k, o)).handle;
}

// Auto-Boolean (Plasticity): berührt die Region einen Körper, wird vereint (nach außen) oder abgezogen (hinein).
async function autoBooleanZiel(k: Kontext, region: Region): Promise<{ ziel: Koerper; welt: Handle; historie: TagHistorie | null; materialSeite: 1 | -1 } | null> {
  const z = k.zustand();
  for (const o of z.szene.objekte.values()) {
    if (o.art !== "koerper" || !o.sichtbar) continue;
    const { handle: welt, historie } = await weltMitHistorie(k, o);
    // Auf welcher Seite liegt Material? Dünnes Probeprisma in ±Normale mit dem Körper schneiden
    const probe = async (vz: 1 | -1) => {
      const r = await k.kern.anfrage("hochziehen", { profil: region.handle, hoehe: 0.01 * vz, richtung: region.ebene.normale, boolean: { art: "schneiden", ziel: welt } }, { signal: k.signal }).catch(() => null);
      return r ? (await k.kern.anfrage("info", { handle: r.koerper }, { signal: k.signal })).volumen : 0;
    };
    // Region ganz im Körper (Ebene mittig) zählt als berührend: nach Push/Pull, Boolean, Rundung liegt der
    // Körper als Compound vor – der Kern prüft seit 1.2 auch dort, ob die Region im Inneren liegt (messen.innen)
    const d = await k.kern.anfrage("messen", { a: { handle: region.handle }, b: { handle: welt } }, { signal: k.signal });
    if (d.abstand > 1e-6) continue;
    return { ziel: o, welt, historie, materialSeite: (await probe(1)) > 1e-9 ? 1 : -1 };
  }
  return null;
}

async function hochziehen(k: Kontext) {
  const region = await regionWaehlen(k);
  const n = einheit(region.ebene.normale);
  const info = await k.kern.anfrage("info", { handle: region.handle }, { signal: k.signal });
  const mitte = info.flaechen[0]?.mitte ?? region.ebene.ursprung;
  const modus = (k.parameter as { boolean?: string } | undefined)?.boolean ?? "auto";
  const auto = modus === "neu" ? null : await autoBooleanZiel(k, region);
  if ((modus === "vereinen" || modus === "abziehen") && !auto) throw new Error(inGefuehrt() ? tr("Kein Teil berührt die Fläche – verbinden oder abziehen geht hier nicht") : WERKSTATT_TEXTE.keinZiel);
  const art = (h: number): BooleanArt => modus === "vereinen" || modus === "abziehen" ? modus : (Math.sign(h) === auto?.materialSeite ? "abziehen" : "vereinen");
  const rechnen = (h: number) =>
    k.kern.anfrage("hochziehen", { profil: region.handle, hoehe: h, richtung: n, boolean: auto ? { art: art(h), ziel: auto.welt } : undefined }, { signal: k.signal });

  const v = new Vorschau<number, KoerperErgebnis>(
    async (h) => {
      const r = await rechnen(h);
      k.belegen(r.koerper);
      return r;
    },
    (r) => k.freigeben(r.koerper),
  );
  v.onAenderung = (s) => (vorschauKoerper.value = s.ergebnis?.koerper ?? null);
  if (auto) vorschauErsetzt.value = auto.ziel.id;
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    vorschauErsetzt.value = null;
  });

  const hoehe = await hoeheFragen(k, mitte, n, (h) => Math.abs(h) > 1e-6 && v.setze(h));
  await v.untaetig();
  const fertig = v.passtZu(hoehe) ? v.uebernehmen()! : await rechnen(hoehe);
  const z = k.zustand();
  if (auto) {
    // Ziel flach in Weltlage; Flächenfarben über einbacken + hochziehen/boolean
    const neu = geometrieErsetzen(z.szene, auto.ziel.id, { handle: fertig.koerper, historien: [auto.historie, fertig.historie], platzierung: EINS });
    uebernehmenMitHinweisen(k, art(hoehe) === "vereinen" ? tr("Hochziehen (vereint)") : tr("Hochziehen (abgezogen)"), { szene: neu.szene, auswahl: nurDiese([auto.ziel.id]) }, neu.hinweise);
  } else {
    const o = koerperObjekt(z, fertig.koerper, tr("Körper"));
    const fi = await k.kern.anfrage("info", { handle: fertig.koerper }, { signal: k.signal });
    let seite = 0;
    o.rollen = fi.flaechen.map((f) => ({ name: f.typ === "eben" && f.ebene && Math.abs(punkt(f.ebene.normale, n)) > 0.999 ? (Math.abs(punkt(minus(f.mitte, region.ebene.ursprung), n)) < 1e-6 ? "boden" : "deckel") : `seite-${++seite}`, tags: [f.tag] }));
    k.uebernehmen(tr("Hochziehen"), { szene: mitObjekt(z.szene, o), auswahl: nurDiese([o.id]) });
  }
}

// ── Kanten ─────────────────────────────────────────────────────────────────
// der Kantengriff (Ansicht) startet bearbeiten.rundung mit {objekt, kanten, griff, basis, richtung}: der Wert
// folgt der Maus entlang der Winkelhalbierenden (Raster 0,5, Umschalt fein 0,1, Strg frei), C schaltet auf Fase,
// B zurück, Loslassen übernimmt („Rundung 2 mm an 4 Kanten“). Ein Klick ohne Zug (zahl) öffnet das Feld.
interface KantenGriffParameter {
  objekt?: string;
  kanten?: number[];
  flaeche?: number;
  griff?: boolean;
  zahl?: boolean;
  basis?: Vec3;
  richtung?: Vec3; // Winkelhalbierende nach innen (Welt)
}

function kantenAuswahl(k: Kontext, p?: KantenGriffParameter): { objekt: Koerper; kanten: number[] } {
  const z = k.zustand();
  if (p?.objekt && p.kanten?.length) {
    const o = z.szene.objekte.get(p.objekt);
    if (o?.art !== "koerper") throw fehler(tr("Die Kanten gehören zu keinem Körper"));
    return { objekt: o, kanten: p.kanten };
  }
  const teile = z.auswahl.teile.filter((t) => t.art === "kante");
  if (teile.length === 0) throw fehler(inGefuehrt() ? tr("Erst eine Kante anklicken – vorher oben in der Ansicht auf „Kanten“ schalten (Taste 3)") : WERKSTATT_TEXTE.kanteWaehlen);
  const id = teile[0].objekt;
  const o = z.szene.objekte.get(id);
  if (o?.art !== "koerper") throw fehler(tr("Die Kanten gehören zu keinem Körper"));
  return { objekt: o, kanten: teile.filter((t) => t.objekt === id).map((t) => t.tag) };
}

const kantenZahl = (v: number) => komma(String(Math.round(v * 1000) / 1000));
const kantenName = (art: "rundung" | "fase", mass: number, n: number, extra: { radius2?: number; breite2?: number; winkel?: number } = {}) => {
  const ende = n > 1 ? tr` an ${n} Kanten` : "";
  if (art === "rundung") {
    if (extra.radius2 && extra.radius2 > 0 && Math.abs(extra.radius2 - mass) > 1e-9)
      return `${tr("Rundung")} ${kantenZahl(mass)}–${kantenZahl(extra.radius2)} mm${ende}`;
    return `${tr("Rundung")} ${kantenZahl(mass)} mm${ende}`;
  }
  if (extra.winkel && extra.winkel > 0) return `${tr("Fase")} ${kantenZahl(mass)} mm × ${kantenZahl(extra.winkel)}°${ende}`;
  if (extra.breite2 && extra.breite2 > 0 && Math.abs(extra.breite2 - mass) > 1e-9)
    return `${tr("Fase")} ${kantenZahl(mass)} × ${kantenZahl(extra.breite2)} mm${ende}`;
  return `${tr("Fase")} ${kantenZahl(mass)} mm${ende}`;
};

function kantenBefehl(start: "rundung" | "fase") {
  return async (k: Kontext) => {
    const p = (k.parameter ?? undefined) as KantenGriffParameter | undefined;
    const { objekt, kanten } = kantenAuswahl(k, p);
    const bezugsFlaeche = p?.flaeche ?? k.zustand().auswahl.teile.find((t) => t.art === "flaeche" && t.objekt === objekt.id)?.tag;
    let art = start;
    let radius2 = 0;
    let breite2 = 0;
    let winkel = 0;
    const name = () => (art === "rundung" ? tr("Radius") : tr("Breite"));
    // Maße gelten in Welt-mm (Zugweg, Raster, Feld, Schrittname); der Kern rechnet lokal – bei einem skalierten Körper
    // (nur gleichmäßig) also durch den Platzierungsmaßstab, wie Wand ziehen
    const skala = laenge([objekt.platzierung[0], objekt.platzierung[1], objekt.platzierung[2]]) || 1;
    const rechnen = (m: number, a = art, r2 = radius2, b2 = breite2, w = winkel) =>
      a === "rundung"
        ? k.kern.anfrage("rundung", { koerper: objekt.handle, kanten, radius: m / skala, ...(r2 > 0 && { radius2: r2 / skala }) }, { signal: k.signal })
        : k.kern.anfrage(
            "fase",
            {
              koerper: objekt.handle,
              kanten,
              breite: m / skala,
              ...(b2 > 0 && { breite2: b2 / skala }),
              ...(w > 0 && { winkel: w }),
              ...((b2 > 0 || w > 0) && bezugsFlaeche !== undefined && { flaeche: bezugsFlaeche }),
            },
            { signal: k.signal },
          );
    // Vorschau je (Art, Maß, Zusatzwerte): ein Wechsel C/B oder Seitenfeld rechnet neu
    const v = new Vorschau<string, KoerperErgebnis>(
      async (schluessel) => {
        const [a, m, r2, b2, w] = schluessel.split(":");
        const r = await rechnen(Number(m), a as "rundung" | "fase", Number(r2), Number(b2), Number(w));
        k.belegen(r.koerper);
        return r;
      },
      (r) => k.freigeben(r.koerper),
    );
    let vorschauFehler: string | null = null;
    // Nach dem Bestätigen wird das Ergebnis das neue Teil: was dann noch aus dem Kern kommt, wird nicht mehr als
    // Vorschau gezeigt – ihr Netz sähe niemand, und das Netz des neuen Teils wartete im Kern dahinter.
    let uebernimmt = false;
    v.onAenderung = (s) => {
      if (uebernimmt) return;
      vorschauKoerper.value = s.ergebnis?.koerper ?? null;
      vorschauFehler = s.fehler ? (art === "rundung" ? tr("Radius zu groß") : tr("Breite zu groß")) : null;
    };
    vorschauErsetzt.value = objekt.id;
    vorschauMatrix.value = objekt.platzierung; // lokal gerechnet → wie der Körper platzieren
    k.amEnde(() => {
      v.verwerfen();
      vorschauKoerper.value = null;
      vorschauErsetzt.value = null;
      vorschauMatrix.value = null;
      zugAnzeige.value = null;
    });
    const schluessel = (m: number) => `${art}:${m}:${radius2}:${breite2}:${winkel}`;
    const setzen = (m: number) => m > 0 && v.setze(schluessel(m));
    const fertigMit = async (mass: number) => {
      if (!(mass > 0)) throw fehler(tr`${name()} muss größer als 0 sein`);
      uebernimmt = true;
      await v.untaetig();
      const fertig = v.passtZu(schluessel(mass)) ? v.uebernehmen()! : await rechnen(mass);
      // lokal gerechnet: Platzierung bleibt, Körper wird flach, Farben folgen der Historie
      const neu = geometrieErsetzen(k.zustand().szene, objekt.id, { handle: fertig.koerper, historien: [fertig.historie] });
      uebernehmenMitHinweisen(
        k,
        kantenName(art, mass, kanten.length, { radius2, breite2, winkel }),
        { szene: neu.szene, auswahl: k.zustand().auswahl.teile.length ? k.zustand().auswahl : nurDiese([objekt.id]) },
        neu.hinweise,
      );
    };

    // Kantengriff: der Wert folgt der Maus entlang der Halbierenden, Loslassen übernimmt
    if (p?.griff && !p.zahl && p.basis && p.richtung && k.quelle === "nutzer") {
      const basis = p.basis;
      const h = einheit(p.richtung);
      const blick = blickRichtung() ?? [0, 1, -1];
      let quer = kreuz(h, blick);
      if (laenge(quer) < 1e-6) quer = kreuz(h, Math.abs(h[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
      const ebene: Ebene = { ursprung: basis, normale: einheit(kreuz(quer, h)), xRichtung: h };
      let wert = 0;
      const ausPunkt = (q: { roh?: Vec3; fein?: boolean; frei?: boolean }) => (q.roh ? kantenWert(punkt(minus(q.roh, basis), h), { fein: q.fein, frei: q.frei }) : null);
      const zeigen = (m: number, o: { fein?: boolean; frei?: boolean; getippt?: boolean } = {}) =>
        (zugAnzeige.value = { text: `${art === "rundung" ? tr("Rundung") : tr("Fase")} ${komma(String(m))} mm${kanten.length > 1 ? tr` · ${kanten.length} Kanten` : ""}${vorschauFehler ? ` · ${vorschauFehler}` : ""}`, fein: !!o.fein, frei: !!o.frei, getippt: !!o.getippt });
      zeigen(0);
      for (;;) {
        const r = await k.frage({
          hinweis: tr`${art === "rundung" ? tr("Rundung") : tr("Fase")} ziehen – C Fase · B Rundung · Zahl tippen · Umschalt fein · Strg frei`,
          punkt: true,
          felder: [{ name: name(), einheit: "mm" }],
          fertigErlaubt: true,
          zug: true,
          zugEbene: ebene,
          achse: { ursprung: basis, richtung: h },
          fangOhne: [objekt.id],
          wahl: [
            { wert: "rundung", name: tr("Rundung"), taste: "b", an: art === "rundung", hinweis: tr("Kante runden (Radius = Zugweg)") },
            { wert: "fase", name: tr("Fase"), taste: "c", an: art === "fase", hinweis: tr("Kante fasen (Breite = Zugweg)") },
          ],
          info: [{ name: tr("Kanten"), wert: String(kanten.length) }, ...(objekt.erzeuger ? [{ name: tr("Hinweis"), wert: tr`macht ‚${objekt.name}‘ flach` }] : []), ...(vorschauFehler ? [{ name: tr("Geht nicht"), wert: vorschauFehler }] : [])],
          beiBewegung: (q) => {
            const m = ausPunkt(q);
            if (m === null) return;
            wert = m;
            setzen(m);
            zeigen(m, q);
          },
          beiEingabe: (w) => {
            if (!w[0] || !(w[0] > 0)) return;
            wert = w[0];
            setzen(w[0]);
            zeigen(w[0], { getippt: true });
          },
        });
        if (r.art === "wahl" && (r.wert === "rundung" || r.wert === "fase")) {
          art = r.wert;
          setzen(wert);
          zeigen(wert);
          continue;
        }
        if (r.art === "werte") return fertigMit(r.werte[0] ?? wert);
        if (r.art === "fertig") return wert > 0 ? fertigMit(wert) : undefined;
        if (r.art === "punkt") {
          const m = ausPunkt(r.punkt) ?? wert;
          return m > 0 ? fertigMit(m) : undefined; // ohne Zugweg: kein Schritt
        }
      }
    }

    let aktuell = 1;
    v.setze(schluessel(aktuell));
    for (;;) {
      const seitenFelder =
        art === "rundung"
          ? [{ id: "radius2", name: tr("Endradius"), einheit: "mm" as const, wert: radius2, min: 0, ort: "seite" as const, abschnitt: tr("Variabel") }]
          : [
              { id: "breite2", name: tr("2. Breite"), einheit: "mm" as const, wert: breite2, min: 0, ort: "seite" as const, abschnitt: tr("Asymmetrisch") },
              { id: "winkel", name: tr("Winkel"), einheit: "°" as const, wert: winkel, min: 0, max: 89.9, ort: "seite" as const, abschnitt: tr("Asymmetrisch") },
            ];
      const r = await k.frage({
        hinweis: tr`${name()} tippen und Enter – ${kanten.length} Kante${kanten.length === 1 ? "" : "n"} gewählt`,
        punkt: false,
        felder: [{ name: name(), einheit: "mm", wert: aktuell }, ...seitenFelder],
        fertigErlaubt: true,
        beiEingabe: (w) => {
          if (w[0] && w[0] > 0) {
            aktuell = w[0];
            v.setze(schluessel(aktuell));
          }
        },
      });
      if (r.art === "feld") {
        const val = Number(r.wert);
        if (r.feld === "radius2" && Number.isFinite(val) && val >= 0) radius2 = val;
        else if (r.feld === "breite2" && Number.isFinite(val) && val >= 0) {
          breite2 = val;
          if (breite2 > 0) winkel = 0;
        } else if (r.feld === "winkel" && Number.isFinite(val) && val >= 0 && val < 90) {
          winkel = val;
          if (winkel > 0) breite2 = 0;
        }
        v.setze(schluessel(aktuell));
        continue;
      }
      await fertigMit(r.art === "werte" ? r.werte[0] : aktuell);
      return;
    }
  };
}

// ── Transformieren ─────────────────────────────────────────────────────────
async function verschieben(k: Kontext) {
  const z0 = k.zustand();
  const gewaehlt = z0.auswahl.objekte.filter((id) => z0.szene.objekte.has(id));
  if (gewaehlt.length === 0) throw fehler(tr("Erst Objekte auswählen"));
  const ids = gewaehlt;
  let achse: "x" | "y" | "z" | null = null;
  let start: Vec3 | null = null;
  const zeigen = linienZeigen(k);
  for (;;) {
    const felder = achse ? [{ name: achse.toUpperCase(), einheit: "mm" as const }] : (["X", "Y", "Z"] as const).map((name) => ({ name, einheit: "mm" as const, leer: 0 }));
    const r = await k.frage({
      hinweis: start ? tr("Zielpunkt setzen – oder Abstand tippen") : tr`Verschieben${achse ? tr` entlang ${achse.toUpperCase()}` : ""}: Abstand tippen oder Basispunkt setzen (x/y/z sperrt die Achse)`,
      punkt: true,
      felder,
      fertigErlaubt: false,
      achsen: true,
      basis: start ?? undefined,
      beiBewegung: start ? (p) => zeigen([[start!, p.p]]) : undefined,
    });
    if (r.art === "achse") {
      achse = achse === r.achse ? null : r.achse;
      continue;
    }
    let d: Vec3;
    if (r.art === "werte") {
      d = achse ? (mal(achse === "x" ? [1, 0, 0] : achse === "y" ? [0, 1, 0] : [0, 0, 1], r.werte[0]) as Vec3) : [r.werte[0] ?? 0, r.werte[1] ?? 0, r.werte[2] ?? 0];
    } else if (r.art === "punkt") {
      if (!start) {
        start = r.punkt.p;
        continue;
      }
      d = minus(r.punkt.p, start);
      if (achse) d = achse === "x" ? [d[0], 0, 0] : achse === "y" ? [0, d[1], 0] : [0, 0, d[2]];
    } else continue;
    if (laenge(d) < 1e-9) return;
    await verschiebungUebernehmen(k, ids, d);
    return;
  }
}

async function verschiebungUebernehmen(k: Kontext, ids: string[], d: Vec3) {
  const z = k.zustand();
  let s = z.szene;
  for (const id of ids) {
    const o = s.objekte.get(id)!;
    if (o.art === "kurve") {
      // Kurven werden eingebacken: Regionen brauchen sie in Weltkoordinaten
      const r = await k.kern.anfrage("einbacken", { handle: o.handle, matrix: verschiebung(d) }, { signal: k.signal });
      const ebene = o.ebene ? { ...o.ebene, ursprung: plus(o.ebene.ursprung, d) } : undefined;
      s = mitObjekt(s, { ...o, handle: r.handle, ebene, erzeuger: undefined });
    } else if (o.art === "ebene" || o.art === "skizze") {
      // Konstruktionsebene: fixierte wandern, mit Bezug folgen sie ihm
      if (!o.bezug) s = mitObjekt(s, { ...o, ebene: { ...o.ebene, ursprung: plus(o.ebene.ursprung, d) } });
    } else s = mitObjekt(s, { ...o, platzierung: matMal(verschiebung(d), o.platzierung) } as SzObjekt);
  }
  k.uebernehmen(tr`Verschieben ${[d[0], d[1], d[2]].map((v) => Math.round(v * 1000) / 1000).join(" / ")}`, { szene: s, auswahl: z.auswahl });
}

// ── Bearbeiten ─────────────────────────────────────────────────────────────
async function loeschen(k: Kontext) {
  const z = k.zustand();
  // Skizzenmodus: gewählte Elemente, Bedingungen oder Maße der Skizze – nicht die ganze Skizze
  const sk = z.auswahl.teile.find((t) => t.art === "element")?.objekt;
  const r = sk ? elementeLoeschen(z.szene, z.auswahl, sk) : null;
  if (r) return k.uebernehmen(r.name, { szene: r.szene, auswahl: r.auswahl });
  // Skizzenteile gewählt, aber nichts davon löschbar (nur Punkte, veraltete Nummern): nie auf die ganze Skizze ausweichen
  if (sk) throw fehler(tr("Punkte allein lassen sich nicht löschen – ein Element, eine Bedingung oder ein Maß wählen"));
  const ids = z.auswahl.objekte.filter((id) => z.szene.objekte.has(id));
  if (ids.length === 0) throw fehler(tr("Nichts ausgewählt"));
  sperrePruefen(z.szene, ids, "loeschen"); // Objekt-Sperre (auch wenn die Auswahl erst im Befehl entstand)
  const name = ids.length === 1 ? z.szene.objekte.get(ids[0])!.name : "";
  k.uebernehmen(ids.length === 1 ? tr`${name} löschen` : tr`${ids.length} Objekte löschen`, { szene: ohneObjekte(z.szene, ids), auswahl: LEERE_AUSWAHL });
  // Rezept-Teile (1.0): was verloren geht – die Werte; das Rezept bleibt, Rückgängig holt das Teil zurück
  const hinweis = loeschHinweis(z.szene, ids);
  if (hinweis) meldung.value = { text: hinweis, art: "info" };
  // „Geführt“: nichts verschwindet wortlos – die Meldung sagt, dass es weg ist und wie es zurückkommt (die anderen Anordnungen löschen still wie gewohnt)
  else if (anordnung(einstellungen.peek()) === "gefuehrt")
    meldung.value = { text: ids.length === 1 ? tr`‚${name}‘ gelöscht – ↶ Rückgängig holt es zurück` : tr`${ids.length} Teile gelöscht – ↶ Rückgängig holt sie zurück`, art: "info" };
}

// Duplizieren: Kopien an gleicher Stelle. Kopierte Satz-Teile bekommen eine neue Satz-Id (nachDuplizieren des Erzeuger-Rahmens); bildeten die Originale die
// ganze Gruppe ihres Satzes, kommt die Kopie in eine eigene Gruppe („Gehäuse 2“). Merkmale und basis bleiben (lokal).
async function duplizieren(k: Kontext) {
  const z = k.zustand();
  const ids = z.auswahl.objekte.filter((id) => z.szene.objekte.has(id));
  if (ids.length === 0) throw fehler(tr("Nichts ausgewählt"));
  let s = z.szene;
  const zuordnung = new Map<string, string>();
  const kopien: SzObjekt[] = [];
  for (const id of ids) {
    const o = s.objekte.get(id)!;
    const kopie = { ...o, id: neueId(), name: nummeriert({ ...z, szene: s }, o.name.replace(/ \d+$/, "")) } as SzObjekt;
    s = mitObjekt(s, kopie);
    zuordnung.set(id, kopie.id);
    kopien.push(kopie);
  }
  s = kopienEinordnen(z.szene, s, einheitenNeu(nachDuplizieren(kopien, zuordnung)), zuordnung);
  uebernehmenMitHinweisen(k, tr("Duplizieren"), { szene: s, auswahl: nurDiese([...zuordnung.values()]) }, []);
}

// Starre Druckeinheiten der Kopien: Kopien derselben Einheit bilden eine neue gemeinsame, eine allein kopierte
// verliert sie (sonst hinge die Kopie im Export an der Einheit des Originals)
function einheitenNeu(kopien: SzObjekt[]): SzObjekt[] {
  const einheit = (o: SzObjekt) => (o.art === "koerper" || o.art === "netz" ? o.einheit : undefined);
  const zahl = new Map<string, number>();
  for (const o of kopien) {
    const e = einheit(o);
    if (e !== undefined) zahl.set(e, (zahl.get(e) ?? 0) + 1);
  }
  const neu = new Map<string, string>();
  return kopien.map((o) => {
    const e = einheit(o);
    if (e === undefined) return o;
    if ((zahl.get(e) ?? 0) < 2) {
      const { einheit: _e, ...ohne } = o as Extract<SzObjekt, { art: "koerper" }>;
      void _e;
      return ohne as SzObjekt;
    }
    if (!neu.has(e)) neu.set(e, neueId("e"));
    return { ...o, einheit: neu.get(e) } as SzObjekt;
  });
}

// Kopien in die Szene: bildeten die Originale eines Satzes zusammen genau die Mitglieder ihrer Gruppe, kommen ihre
// Kopien (neue Satz-Id) in eine neue Gruppe daneben (Name wie die alte, nächste freie Nummer, gleiche Eltern) – sonst
// bleiben die Kopien in der Gruppe ihrer Originale
function kopienEinordnen(alt: Szene, s: Szene, kopien: readonly SzObjekt[], zuordnung: ReadonlyMap<string, string>): Szene {
  const original = new Map([...zuordnung].map(([a, n]) => [n, a]));
  const jeSatz = new Map<string, SzObjekt[]>();
  for (const o of kopien) {
    const satz = o.art === "koerper" ? o.erzeuger?.satz?.id : undefined;
    if (satz !== undefined) jeSatz.set(satz, [...(jeSatz.get(satz) ?? []), o]);
  }
  let gruppen = s.gruppen;
  const neueGruppe = new Map<string, string>(); // Kopie → neue Gruppe
  for (const teile of jeSatz.values()) {
    const g = teile[0].gruppe;
    const vorlage = g === undefined ? undefined : alt.gruppen.find((x) => x.id === g);
    if (!vorlage || teile.some((t) => t.gruppe !== g)) continue;
    const originale = new Set(teile.map((t) => original.get(t.id)));
    const mitglieder = gruppenMitglieder(alt, vorlage.id);
    if (mitglieder.length !== originale.size || !mitglieder.every((id) => originale.has(id))) continue;
    const namen = new Set(gruppen.map((x) => x.name));
    const stamm = vorlage.name.replace(/ \d+$/, "");
    let n = 1;
    while (namen.has(`${stamm} ${n}`)) n++;
    const id = neueId("g");
    gruppen = [...gruppen, { ...vorlage, id, name: `${stamm} ${n}` }];
    for (const t of teile) neueGruppe.set(t.id, id);
  }
  let aus: Szene = gruppen === s.gruppen ? s : { ...s, gruppen };
  for (const o of kopien) aus = mitObjekt(aus, neueGruppe.has(o.id) ? ({ ...o, gruppe: neueGruppe.get(o.id) } as SzObjekt) : o);
  return aus;
}

let angemeldet = false;
export function grundwerkzeugeAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen("kurven.rechteck", rechteck);
  ausfuehrungSetzen("kurven.kreis", kreis);
  grundkoerperAnmelden(); // Quader, Zylinder, Kugel sind Erzeuger
  pushpullAnmelden(); // Wand ziehen
  koerpermassAnmelden(); // Körpermaße
  masseAnmelden(); // Maße am Objekt
  ausfuehrungSetzen(QUADER_BEFEHL, grundBefehl(QUADER as unknown as BeliebigerErzeuger, quader));
  ausfuehrungSetzen("kurven.polylinie", polylinie);
  ausfuehrungSetzen(ZYLINDER_BEFEHL, grundBefehl(ZYLINDER as unknown as BeliebigerErzeuger, zylinder));
  ausfuehrungSetzen(KUGEL_BEFEHL, grundBefehl(KUGEL as unknown as BeliebigerErzeuger, kugel));
  ausfuehrungSetzen("koerper.boolean", boolesch);
  ausfuehrungSetzen("messen.abstand", messen);
  ausfuehrungSetzen("koerper.hochziehen", hochziehen);
  ausfuehrungSetzen("bearbeiten.rundung", kantenBefehl("rundung"));
  ausfuehrungSetzen("bearbeiten.fase", kantenBefehl("fase"));
  ausfuehrungSetzen("transform.verschieben", verschieben);
  ausfuehrungSetzen("bearbeiten.loeschen", loeschen);
  ausfuehrungSetzen("bearbeiten.duplizieren", duplizieren);
  direktSetzen("bearbeiten.rueckgaengig", rueckgaengig);
  direktSetzen("bearbeiten.wiederholen", wiederholen);

}
