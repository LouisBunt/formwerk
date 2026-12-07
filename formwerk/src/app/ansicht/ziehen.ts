// Ziehen und Verschieben im Befehlsrahmen (Zug-Automat und Verschieben mit Vorschau).
//
// - `transform.ziehen` (intern): Die Ansicht startet ihn ab 4 px Zug am Körper oder an einem Gizmo-Griff
//   (bindung2.ts onZugStart) mit {ids, basis, griff?, ebene?}. Seine ERSTE Frage steht synchron nach starten() – kein
//   await davor (sonst würde ein schneller zweiter Zug zum Rechteck). Die Ansicht liefert Punkte auf der Zugebene bzw.
//   der gesperrten Achse (Punkt.roh), Umschalt = fein (1/10 der Maus, 0,1-mm-Raster, ohne Sprung), Strg = frei.
//   Gerundet wird relativ zur Startlage. Zahl tippen geht in die Felder X/Y/Z (die erste Ziffer ins Feld der
//   dominanten Achse, feldStart); danach übernimmt das Loslassen nicht mehr – Enter oder ein Klick übernimmt exakt,
//   Esc oder Rechtsklick bricht ab. x/y/z sperrt eine Weltachse durch die Basis, c schaltet „Kopie“.
//   Ein Klick ohne Zug auf einen Griff startet ihn im Zahlenmodus (keine Punkte, Feld fokussiert).
// - G (transform.verschieben) folgt der Maus: Basis ist die Mausstelle beim Druck auf G, ohne Maus die Mitte der
//   Unterseite. Ohne Auswahl gilt der Körper unter der Maus. b = Basispunkt wählen (Punkt zu Punkt), c = Kopie.
// - Umschalt+D (bearbeiten.duplizieren): dupliziert und folgt sofort; Duplizieren + Verschieben ist EIN Schritt
//   (uebernehmen {ersetzen}). Esc lässt die Kopie deckungsgleich liegen (wie Blender).
// - Fernsteuerung: G und Duplizieren bleiben dort, wie sie waren (Skript-Hilfe in skript.ts: Basispunkt → Zielpunkt
//   bzw. „keine Fragen“) – die neuen Abläufe gelten nur für die Oberfläche. transform.ziehen ist nicht per Fern startbar.
// - Vorschau nur über Matrizen (hilfen.ts vorschauBewegung, Kopie: vorschauListe) – kein Kernaufruf je Mausbewegung.
// - Ein Zug ist EIN Verlaufsschritt, die Auswahl (= gezogene Objekte) eingeschlossen. Körper übernehmen sofort;
//   Kurven backen ein und laufen dafür der Reihe nach (bewegungUebernehmen): ein zweiter Zug, losgelassen während der
//   erste noch rechnet, setzt auf dessen Ergebnis auf. Ändert sich die Szene in der Zwischenzeit (Rückgängig),
//   verfallen die wartenden Züge mit Meldung.
// - Fangen beim Ziehen und bei G: liefert die Ansicht einen FREMDEN Fangpunkt (Ecke, Mitte, Zentrum, Schnitt,
//   Kante, Hilfslinie – fang.ts), gilt Δ = Fangpunkt − Basis voll in 3D: der Körper verlässt die Zugebene, wenn die
//   Zielecke höher liegt. Mit Achsensperre (x/y/z, Pfeil) wird Δ auf die Achse projiziert, mit einem Ebenengriff auf
//   die Griffebene. Umschalt und Strg schalten den Fang ab (die Ansicht fängt dann nicht), getippte Zahlen gehen vor.
//   Der Zug-HUD nennt den Fang. Die Basis von G ist ein eigener Fangpunkt unter dem Zeiger (greifpunktFangen).

import { batch } from "@preact/signals";
import * as THREE from "three";
import { type Anforderung, type Ausfuehrung, type Feld, type Kontext, meldung, type Punkt, type WahlOption } from "../../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl } from "../../befehle/register.ts";
import type { Ebene, Handle, Matrix4, Vec3 } from "../../kern2/protokoll.ts";
import { mitObjekt, type Szene, type SzObjekt, type Zustand } from "../../szene/szene.ts";
import { anwenden, matMal, plus, verschiebung } from "../../werkzeuge/mathe.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { ausstehendeLagen, blickRichtung, greifpunktFangen, mausObjekt, mausPunkt, vorschauAuswahl, vorschauBewegung, vorschauListe, zugAnzeige } from "../hilfen.ts";
import { k as kern, uebernehmen, zustand } from "../zustand.ts";
import type { GriffArt } from "./gizmo.ts";
import { feinAnker, type ZugAnker, zugText } from "./zugmathe.ts";
import { gebiet, tr } from "../../sprache/sprache.ts";

export const ZIEHEN_ID = "transform.ziehen";
// Zahlenmodus am Gizmo (Klick ohne Zug): Pfeil → Ziehen, Ring → Drehen, Würfel → Skalieren (transform.ts)
export const ZAHLENMODUS_IDS: ReadonlySet<string> = new Set([ZIEHEN_ID, "transform.drehen", "transform.skalieren"]);

export type Achse = "x" | "y" | "z";
const ACHSE: Readonly<Record<Achse, Vec3>> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const ACHSEN: readonly Achse[] = ["x", "y", "z"];
const V = (p: readonly number[]) => new THREE.Vector3(p[0], p[1], p[2]);
const v3 = (v: THREE.Vector3): Vec3 => [v.x + 0, v.y + 0, v.z + 0];
const z3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// Was die Ansicht beim Zugstart mitgibt (starten(ZIEHEN_ID, { parameter }))
export interface ZugParameter {
  ids: string[]; // gegriffene Objekte (Auswahl bzw. der Körper unter der Maus)
  basis: Vec3; // Punkt unter dem Mauszeiger beim Drücken – auf dem Körper bzw. auf Pfeil-Achse oder Griff-Ebene
  griff?: GriffArt; // Gizmo-Griff (Pfeil oder Ebenenquadrat)
  ebene?: Ebene; // Zugebene beim freien Zug (fehlt: aus der Blickrichtung, zugEbeneFuer)
  zahl?: boolean; // Klick ohne Zug auf einen Griff: nur Zahleneingabe
  kopie?: boolean; // Alt beim Start: Kopie ziehen
}

// ── Reine Helfer ────────────────────────────────────────────────────────────────────────────────────────

// Zugebene durch einen Punkt: waagrecht; bei flachem Blick (Höhenwinkel < 20°, |blick·z| < 0,342) die
// senkrechte Achsebene, die der Kamera am meisten zugewandt ist (Vorne → XZ, Rechts → YZ) – sonst schnitte der
// Strahl die waagrechte Ebene streifend, und der Körper spränge. Ohne Blick (Tests, Fern) waagrecht.
export const FLACHER_BLICK = 0.342;
export function zugEbeneFuer(blick: readonly number[] | null | undefined, durch: Vec3): Ebene {
  const l = blick ? Math.hypot(blick[0], blick[1], blick[2]) : 0;
  if (!blick || !(l > 0) || Math.abs(blick[2] / l) >= FLACHER_BLICK) return { ursprung: [...durch], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
  return Math.abs(blick[1]) >= Math.abs(blick[0]) ? { ursprung: [...durch], normale: [0, 1, 0], xRichtung: [1, 0, 0] } : { ursprung: [...durch], normale: [1, 0, 0], xRichtung: [0, 1, 0] };
}

export const griffAchse = (g: GriffArt | undefined): Achse | null => (g === "x" || g === "y" || g === "z" ? g : null);

// Ebene eines Ebenen-Griffs durch einen Punkt: XY → Normale Z usw.
export function griffEbene(g: "xy" | "xz" | "yz", durch: Vec3): Ebene {
  if (g === "xy") return { ursprung: [...durch], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
  if (g === "xz") return { ursprung: [...durch], normale: [0, 1, 0], xRichtung: [1, 0, 0] };
  return { ursprung: [...durch], normale: [1, 0, 0], xRichtung: [0, 1, 0] };
}

// Weltachsen, die in einer Ebene liegen (XY-Ebene → x, y)
export const ebenenAchsen = (n: readonly number[]): Achse[] => ACHSEN.filter((a) => Math.abs(V(ACHSE[a]).dot(V(n))) < 0.5);

// Versatz für einen Rohwert (relativ zur Basis): Strecke seit dem Anker mal Faktor (fein 1/10), gerundet auf das
// Raster (raster bzw. raster/10; frei = ungerundet) RELATIV zum Anker – wie zugmathe.zugVersatz, nur mit dem
// eingestellten Raster statt fest 1 mm
export function versatz(anker: ZugAnker, roh: THREE.Vector3, fein: boolean, frei: boolean, raster = 1): THREE.Vector3 {
  const f = fein ? 0.1 : 1;
  const schritt = frei ? 0 : raster * f;
  const del = roh.clone().sub(anker.roh).multiplyScalar(f);
  const wert = (a: number, v: number) => (schritt ? Math.round((a + Math.round(v / schritt) * schritt) * 1e9) / 1e9 : a + v) + 0;
  return new THREE.Vector3(wert(anker.wert.x, del.x), wert(anker.wert.y, del.y), wert(anker.wert.z, del.z));
}

// Auf die gesperrte Achse bzw. in die Zugebene (Punkte aus Tests oder Fang liegen nicht immer genau darauf)
function aufZug(r: THREE.Vector3, achse: Achse | null, ebene: Ebene): THREE.Vector3 {
  if (achse) {
    const a = V(ACHSE[achse]);
    return a.multiplyScalar(a.dot(r));
  }
  const n = V(ebene.normale).normalize();
  return r.clone().sub(n.multiplyScalar(n.dot(r)));
}

// Ein fremder Fangpunkt (nicht das Raster): der Zug nimmt ihn voll in 3D
export const gefangen = (p: Punkt) => !!p.fang && p.fang !== "Raster";

// Index des Feldes mit dem größten Betrag (Gleichstand: das erste) – dorthin springt die erste getippte Ziffer
export function dominanteAchse(d: { x: number; y: number; z: number }, achsen: readonly Achse[]): number {
  let best = 0;
  achsen.forEach((a, i) => {
    if (Math.abs(d[a]) > Math.abs(d[achsen[best]]) + 1e-9) best = i;
  });
  return best;
}

const zahlText = (v: number) => (v < 0 ? "−" : "") + Math.abs(v).toLocaleString(gebiet(), { maximumFractionDigits: 3 });

// ── Bewegung fragen (gemeinsam für Ziehen, G und Umschalt+D) ────────────────────────────────────────────

interface Bewegung {
  ids: readonly string[]; // bewegte Objekte
  basis: Vec3; // Greif- bzw. Basispunkt (Welt)
  ebene: Ebene; // Zugebene durch die Basis
  griffAchse: Achse | null; // Pfeil-Griff: seine Achse (x/y/z wechselt sie, löst sie aber nicht)
  feldAchsen: readonly Achse[]; // Felder ohne gesperrte Achse: Ebenen-Griff zwei, sonst X/Y/Z
  zug: boolean; // Maustaste gedrückt (Ziehen) – sonst folgt der Wert der Maus (G)
  zahl: boolean; // Zahlenmodus (Griff-Klick): keine Punkte
  kopie: boolean | null; // null: keine Kopie-Option (Umschalt+D zieht schon die Kopie)
  basisWahl: boolean; // „b“ = Basispunkt wählen (G)
  titel: string;
  kopieVon: readonly string[]; // Vorlagen der Kopie-Vorschau
  griff?: GriffArt;
}
interface BewegungErgebnis {
  d: Vec3;
  kopie: boolean;
}

async function bewegungFragen(k: Kontext, o: Bewegung): Promise<BewegungErgebnis | null> {
  const raster = einstellungen.peek().raster;
  let basis = V(o.basis);
  let ebene = o.ebene;
  let achse: Achse | null = o.griffAchse;
  let kopie = !!o.kopie;
  let punktZuPunkt = false; // nach „b“: Zielpunkt mit Fang statt Zugebene
  let anker: ZugAnker = { roh: new THREE.Vector3(), wert: new THREE.Vector3() };
  let letzt: THREE.Vector3 | null = null; // letzter Rohwert (relativ zur Basis)
  let neuVerankern = false; // Achse gewechselt: nächster Rohwert kommt aus anderer Geometrie – dort ohne Sprung ansetzen
  let fein = false, frei = false;
  let d = new THREE.Vector3(); // Mausversatz
  let fangText: string | null = null; // Fang am Ziel: Name für den Zug-HUD
  let tipp: (number | null)[] = []; // Getipptes der Felder (beiEingabe), Reihenfolge wie felderAchsen()
  const felderAchsen = () => (achse ? [achse] : o.feldAchsen);
  const getipptVersatz = (): THREE.Vector3 | null => {
    if (!tipp.some((v) => v !== null && v !== undefined)) return null;
    const v = new THREE.Vector3();
    felderAchsen().forEach((a, i) => v.add(V(ACHSE[a]).multiplyScalar(tipp[i] ?? 0)));
    return v;
  };
  const werteVersatz = (w: readonly number[]) => {
    const v = new THREE.Vector3();
    felderAchsen().forEach((a, i) => v.add(V(ACHSE[a]).multiplyScalar(w[i] ?? 0)));
    return v;
  };
  const aktuell = () => getipptVersatz() ?? d;
  const s0 = k.zustand().szene;
  const kopierbar = o.kopieVon.map((id) => s0.objekte.get(id)).filter((x): x is Extract<SzObjekt, { handle: Handle }> => !!x && "handle" in x && !x.gesperrt);

  const anzeigeText = (getippt: THREE.Vector3 | null) => {
    if (getippt) return felderAchsen().map((a, i) => `${a.toUpperCase()} ${zahlText(tipp[i] ?? 0)} mm`).join("  ") + (kopie ? tr("  · Kopie") : "");
    const art = achse ?? (o.griff && o.griff.length === 2 ? o.griff : "frei");
    // Gefangen: alle drei Achsen (der Fang darf die Zugebene verlassen)
    const normale = fangText && !achse ? V([0, 0, 0]) : V(ebene.normale);
    return zugText(d, { art, achse: achse ? V(ACHSE[achse]) : undefined, normale, fein, frei }) + (fangText ? `  · ${fangText}` : "") + (kopie ? tr("  · Kopie") : "");
  };
  // Fangpunkt → Versatz: voll in 3D; mit Achsensperre auf die Achse, mit Ebenengriff in die Griffebene
  const fangVersatz = (q: Vec3): THREE.Vector3 => {
    const v = V(q).sub(basis);
    if (achse) return aufZug(v, achse, ebene);
    if (o.griff && o.griff.length === 2) return aufZug(v, null, ebene);
    return v;
  };
  const zeigen = () => {
    const getippt = getipptVersatz();
    const m = verschiebung(v3(getippt ?? d));
    batch(() => {
      if (kopie) {
        vorschauBewegung.value = null;
        vorschauListe.value = kopierbar.map((x) => ({ handle: x.handle, matrix: matMal(m, x.platzierung), stil: "kopie" as const }));
      } else {
        if (vorschauListe.peek().length) vorschauListe.value = [];
        vorschauBewegung.value = { ids: o.ids, matrix: m };
      }
      zugAnzeige.value = { text: anzeigeText(getippt), fein, frei, getippt: !!getippt };
    });
  };
  k.amEnde(() =>
    batch(() => {
      vorschauBewegung.value = null;
      vorschauListe.value = [];
      zugAnzeige.value = null;
    }),
  );

  // Rohwert (Welt) → Mausversatz; fein/frei aus dem Punkt (Umschalt/Strg beim Ereignis)
  const bewegen = (rohWelt: Vec3, pf: boolean, pfr: boolean) => {
    const r = aufZug(V(rohWelt).sub(basis), achse, ebene);
    if (neuVerankern) {
      anker = feinAnker(r, d); // andere Geometrie (Achse an/aus): hier mit dem sichtbaren Wert weiter
      neuVerankern = false;
    } else if (letzt && pf !== fein) anker = feinAnker(letzt, d); // Umschalt: am sichtbaren Wert, ohne Sprung
    fein = pf;
    frei = pfr;
    letzt = r;
    d = aufZug(versatz(anker, r, fein, frei, raster), achse, ebene);
  };

  const frage = (): Omit<Anforderung, "beantworten"> => {
    const a = felderAchsen();
    const felder: Feld[] = a.map((x) => ({ name: x.toUpperCase(), einheit: "mm" as const, ...(a.length > 1 && { leer: 0 }) }));
    const wahl: (WahlOption & { taste: string })[] = [];
    if (o.basisWahl && !punktZuPunkt) wahl.push({ wert: "basis", name: tr("Basispunkt"), taste: "b", hinweis: tr("Punkt am Objekt wählen, dann den Zielpunkt (Punkt zu Punkt)") });
    if (o.kopie !== null) wahl.push({ wert: "kopie", name: tr("Kopie"), taste: "c", an: kopie, hinweis: tr("Das Original bleibt, die Kopie liegt am Ziel") });
    const entlang = achse ? tr` entlang ${achse.toUpperCase()}` : "";
    const hinweis = o.zahl
      ? tr`${o.titel}${entlang}: Abstand tippen, Enter übernimmt`
      : punktZuPunkt
        ? tr`${o.titel}: Zielpunkt setzen – oder Abstand tippen`
        : o.zug
          ? tr`${o.titel}${entlang} – Zahl tippen · x/y/z sperrt · Umschalt fein · Strg frei · Esc bricht ab`
          : tr`${o.titel}${entlang}: Maus bewegt, Klick setzt – oder Abstand tippen (x/y/z sperrt die Achse)`;
    const bewegung = !o.zahl && !punktZuPunkt;
    return {
      hinweis,
      punkt: !o.zahl,
      felder,
      fertigErlaubt: true,
      achsen: true,
      ...(wahl.length && { wahl }),
      ...(bewegung && { zugEbene: { ...ebene, ursprung: v3(basis) }, zug: o.zug, raster: "relativ" as const }),
      ...(bewegung && achse && { achse: { ursprung: v3(basis), richtung: ACHSE[achse] } }),
      ...(!o.zahl && { fangOhne: [...o.ids] }),
      ...(punktZuPunkt && { basis: v3(basis) }),
      feldStart: () => (felderAchsen().length < 2 ? 0 : dominanteAchse(d, felderAchsen())),
      beiBewegung: (p) => {
        if (punktZuPunkt) {
          d = V(p.p).sub(basis);
          if (achse) d = aufZug(d, achse, ebene);
          zeigen();
          return;
        }
        if (gefangen(p)) {
          d = fangVersatz(p.p);
          fangText = (p.fangText ?? p.fang ?? "").replace(/^(\S+) · /, "$1 ") || null; // „Ecke ‚Quader 2‘“
          zeigen();
          return;
        }
        fangText = null;
        if (!p.roh) return; // kein Messwert (Strahl parallel zur Ebene, Blick entlang der Achse): Wert bleibt
        bewegen(p.roh, !!p.fein, !!p.frei);
        zeigen();
      },
      beiEingabe: (w) => {
        tipp = [...w];
        zeigen();
      },
    };
  };

  const ende = (v: THREE.Vector3): BewegungErgebnis | null => (v.lengthSq() < 1e-18 ? null : { d: v3(v), kopie });

  zeigen();
  for (;;) {
    const a = await k.frage(frage());
    if (a.art === "achse") {
      achse = achse === a.achse ? o.griffAchse : a.achse;
      if (achse) d = aufZug(d, achse, ebene);
      neuVerankern = true;
      tipp = []; // neue Felder: Getipptes gilt nicht mehr (der Rahmen setzt getippt zurück)
      zeigen();
      continue;
    }
    if (a.art === "wahl") {
      if (a.wert === "kopie" && o.kopie !== null) kopie = !kopie;
      else if (a.wert === "basis" && o.basisWahl && !punktZuPunkt) {
        vorschauBewegung.value = null; // beim Wählen des Basispunkts steht alles an seinem Platz
        const b = await k.frage({ hinweis: tr`${o.titel}: Basispunkt wählen (Ecke, Mitte, Zentrum)`, punkt: true, felder: [], fertigErlaubt: false });
        if (b.art !== "punkt") continue;
        basis = V(b.punkt.p);
        ebene = { ...ebene, ursprung: v3(basis) };
        punktZuPunkt = true;
        d = new THREE.Vector3();
        tipp = [];
      }
      zeigen();
      continue;
    }
    if (a.art === "werte") return ende(werteVersatz(a.werte));
    if (a.art === "fertig") return ende(aktuell().clone());
    if (a.art === "punkt") {
      const getippt = getipptVersatz();
      if (getippt) return ende(getippt); // nach dem Tippen übernimmt ein Klick exakt den getippten Wert
      if (punktZuPunkt) {
        let v = V(a.punkt.p).sub(basis);
        if (achse) v = aufZug(v, achse, ebene);
        return ende(v);
      }
      if (gefangen(a.punkt)) return ende(fangVersatz(a.punkt.p));
      bewegen(a.punkt.roh ?? a.punkt.p, !!a.punkt.fein, !!a.punkt.frei);
      return ende(d.clone());
    }
  }
}

// ── Übernehmen ─────────────────────────────────────────────────────────────────────────────────────────

// Szene mit verschobenen Objekten: Körper bekommen nur eine neue Matrix, Kurven werden eingebacken (Regionen brauchen
// sie in Weltkoordinaten), ihre Ebene wandert mit; fixierte Konstruktionsebenen wandern wie eine Kurvenebene.
// Gesperrtes bleibt liegen.
async function versetzt(s: Szene, ids: readonly string[], d: Vec3, einbacken: (h: Handle, m: Matrix4) => Promise<Handle>): Promise<Szene> {
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (!o || o.gesperrt) continue;
    if (o.art === "kurve") {
      const handle = await einbacken(o.handle, verschiebung(d));
      const ebene = o.ebene ? { ...o.ebene, ursprung: plus(o.ebene.ursprung, d) } : undefined;
      s = mitObjekt(s, { ...o, handle, ebene, erzeuger: undefined });
    } else if (o.art === "koerper" || o.art === "netz") s = mitObjekt(s, { ...o, platzierung: matMal(verschiebung(d), o.platzierung) });
    else if ((o.art === "ebene" || o.art === "skizze") && !o.bezug) s = mitObjekt(s, { ...o, ebene: { ...o.ebene, ursprung: plus(o.ebene.ursprung, d) } }); // freie Skizzen wie fixierte Ebenen
  }
  return s;
}
const schrittName = (art: string, d: Vec3) => `${art} ${z3(d[0])} / ${z3(d[1])} / ${z3(d[2])}`;
const nurDiese = (s: Szene, ids: readonly string[]) => ({ objekte: ids.filter((id) => s.objekte.has(id)), teile: [] });

// Im Lauf übernehmen (G, Umschalt+D): mit dem Kern des Befehls, abbrechbar
async function imLaufUebernehmen(k: Kontext, ids: readonly string[], d: Vec3, auswahl: readonly string[], o: { name?: string; ersetzen?: boolean } = {}) {
  const z = k.zustand();
  const s = await versetzt(z.szene, ids, d, async (h, m) => (await k.kern.anfrage("einbacken", { handle: h, matrix: m }, { signal: k.signal })).handle);
  if (s === z.szene) return;
  k.uebernehmen(o.name ?? schrittName(tr("Verschieben"), d), { szene: s, auswahl: nurDiese(s, auswahl) }, { ersetzen: o.ersetzen });
}

// Kopie ziehen (c, Alt): Duplizieren wie bearbeiten.duplizieren (Namen, Satz-Ids, Einheiten), dann
// die Kopien versetzen – ein Schritt, gewählt sind die Kopien
let duplizierenOriginal: Ausfuehrung | null = null;
async function kopieUebernehmen(k: Kontext, gezogen: readonly string[], d: Vec3) {
  const dup = duplizierenOriginal ?? befehl("bearbeiten.duplizieren")?.ausfuehren;
  if (!dup) throw fehler(tr("Kopieren geht nicht: Duplizieren ist nicht angemeldet"));
  let kopie: Zustand | null = null;
  const vorher = k.zustand();
  const unter: Kontext = { ...k, zustand: () => ({ ...vorher, auswahl: { objekte: [...gezogen], teile: [] } }), uebernehmen: (_name, neu) => void (kopie = neu) };
  await dup(unter);
  const fertig = kopie as Zustand | null;
  if (!fertig) return;
  const ids = fertig.auswahl.objekte;
  const s = await versetzt(fertig.szene, ids, d, async (h, m) => (await k.kern.anfrage("einbacken", { handle: h, matrix: m }, { signal: k.signal })).handle);
  k.uebernehmen(schrittName(tr("Kopie"), d), { szene: s, auswahl: nurDiese(s, ids) });
}

// Übernahmen eines Zugs laufen der Reihe nach, unabhängig vom Befehl (der ist mit dem Loslassen fertig): Körper
// allein synchron, mit Kurven nach dem Einbacken. Solange eine Übernahme wartet, zeigt die Ansicht die Objekte schon
// am Ziel (ausstehendeLagen, gebunden an das alte Handle). Liefert false, wenn nichts übernommen wurde.
type Ausgang = "uebernommen" | "nichts" | "verworfen";
let reihe: Promise<Ausgang> | null = null; // letzte noch offene Übernahme
let rechnet = false; // eine Übernahme wartet gerade auf den Kern

export function bewegungUebernehmen(ids: readonly string[], d: Vec3, auswahl: readonly string[]): Promise<boolean> {
  const vor = reihe;
  const s = zustand.peek().szene;
  const halten = !!vor || rechnet || ids.some((id) => s.objekte.get(id)?.art === "kurve");
  const gehalten = halten ? lagenHalten(ids, d) : [];
  const lauf: Promise<Ausgang> = vor ? vor.then((a) => (a === "verworfen" ? "verworfen" : jetzt(ids, d, auswahl)), () => "verworfen" as const) : jetzt(ids, d, auswahl);
  if (vor || rechnet) {
    reihe = lauf;
    const fertig = () => void (reihe === lauf && (reihe = null));
    lauf.then(fertig, fertig);
  }
  const loesen = () => lagenLoesen(gehalten);
  lauf.then(loesen, (e) => {
    loesen();
    meldung.value = { text: tr`Verschieben ging nicht: ${e instanceof Error ? e.message : e}`, art: "fehler" };
  });
  return lauf.then((a) => a === "uebernommen", () => false);
}

async function jetzt(ids: readonly string[], d: Vec3, auswahl: readonly string[]): Promise<Ausgang> {
  const z = zustand.peek();
  const s = await versetzt(z.szene, ids, d, async (h, m) => {
    const anfrage = kern().anfrage("einbacken", { handle: h, matrix: m });
    rechnet = true;
    return (await anfrage.finally(() => (rechnet = false))).handle;
  });
  if (s === z.szene) return "nichts";
  // Nur eine geänderte SZENE verwirft (Rückgängig, Befehl, Fernsteuerung während des Einbackens); eine Auswahl, die
  // der Nutzer inzwischen geändert hat, gilt dann auch im übernommenen Schritt
  const neu = zustand.peek();
  if (neu.szene !== z.szene) {
    meldung.value = { text: tr("Verschieben verworfen – die Szene hat sich inzwischen geändert"), art: "info" };
    return "verworfen";
  }
  uebernehmen(schrittName(tr("Verschieben"), d), { szene: s, auswahl: neu.auswahl !== z.auswahl ? neu.auswahl : nurDiese(s, auswahl) });
  return "uebernommen";
}

// Anzeige am Ziel halten: angezeigte Lage (eine noch wartende Übernahme oder der Szenenstand) mal Δ, solange das
// Objekt mit dem jetzigen Handle gezeichnet ist
type Gehalten = [string, { handle: Handle; matrix: Matrix4 }];
function lagenHalten(ids: readonly string[], d: Vec3): Gehalten[] {
  const s = zustand.peek().szene;
  const alt = ausstehendeLagen.peek();
  const neu = new Map(alt);
  const aus: Gehalten[] = [];
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (!o || !("handle" in o) || o.gesperrt) continue;
    const w = alt.get(id);
    const lage = w && w.handle === o.handle ? w.matrix : o.platzierung;
    const e = { handle: o.handle, matrix: matMal(verschiebung(d), lage) };
    neu.set(id, e);
    aus.push([id, e]);
  }
  if (aus.length) ausstehendeLagen.value = neu;
  return aus;
}
function lagenLoesen(gehalten: readonly Gehalten[]) {
  if (!gehalten.length) return;
  const neu = new Map(ausstehendeLagen.peek());
  let anders = false;
  for (const [id, e] of gehalten)
    if (neu.get(id) === e) {
      neu.delete(id);
      anders = true;
    }
  if (anders) ausstehendeLagen.value = neu;
}

// ── Befehle ─────────────────────────────────────────────────────────────────────────────────────────────

const beweglich = (s: Szene, id: string) => {
  const o = s.objekte.get(id);
  return !!o && !o.gesperrt && (o.art === "koerper" || o.art === "kurve" || o.art === "netz" || ((o.art === "ebene" || o.art === "skizze") && !o.bezug));
};

// Ebenen mit Bezug folgen ihm – G, Ziehen, Drehen und Skalieren erklären, warum sie stehen bleiben
export function folgtFehler(s: Szene, ids: readonly string[]): Error | null {
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (o?.art !== "ebene" || !o.bezug) continue;
    const z = o.bezug.art === "bett" ? tr("dem Boden") : `‚${s.objekte.get(o.bezug.ziele[0]?.objekt ?? "")?.name ?? "?"}‘`;
    return fehler(tr`${o.name} folgt ${z} – erst fixieren (Eigenschaften)`);
  }
  return null;
}

// Was eine Bewegung mitnimmt: die Ziele; Gesperrtes bleibt liegen
export function bewegteIds(s: Szene, ids: readonly string[]): string[] {
  return ids.filter((id) => beweglich(s, id));
}

function zugParameter(x: unknown): ZugParameter {
  const p = x as Partial<ZugParameter> | null | undefined;
  const vec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
  if (!p || !Array.isArray(p.ids) || !p.ids.every((i) => typeof i === "string") || !vec(p.basis)) throw fehler(tr("Ziehen braucht {ids, basis}"));
  return p as ZugParameter;
}

// transform.ziehen – die erste Frage kommt synchron (kein await davor)
async function ziehen(k: Kontext) {
  const p = zugParameter(k.parameter);
  const s = k.zustand().szene;
  const gezogen = p.ids.filter((id) => beweglich(s, id));
  const ids = bewegteIds(s, gezogen);
  if (ids.length === 0) return;
  vorschauAuswahl.value = gezogen; // wirkt schon gewählt; übernommen wird die Auswahl im selben Schritt
  k.amEnde(() => (vorschauAuswahl.value = null));
  const achse = griffAchse(p.griff);
  const ebene = p.griff && !achse ? griffEbene(p.griff as "xy" | "xz" | "yz", p.basis) : (p.ebene ?? zugEbeneFuer(blickRichtung(), p.basis));
  const r = await bewegungFragen(k, {
    ids,
    basis: p.basis,
    ebene,
    griffAchse: achse,
    feldAchsen: p.griff && !achse ? ebenenAchsen(ebene.normale) : ACHSEN,
    zug: !p.zahl,
    zahl: !!p.zahl,
    kopie: p.zahl ? null : !!p.kopie, // Zahlenmodus: c gehört der Ansicht (Fase), wie jede Buchstabentaste dort
    basisWahl: false,
    titel: tr("Ziehen"),
    kopieVon: gezogen,
    ...(p.griff && { griff: p.griff }),
  });
  if (!r) return;
  if (r.kopie) return kopieUebernehmen(k, gezogen, r.d);
  // Vorschau und Übernahme in einem Zug: kein Bild mit doppeltem Versatz
  batch(() => {
    vorschauBewegung.value = null;
    void bewegungUebernehmen(ids, r.d, gezogen);
  });
}

// Mitte der Unterseite (Weltlage) – Basis für G ohne Maus
async function unterseitenMitte(k: Kontext, ids: readonly string[]): Promise<Vec3> {
  const s = k.zustand().szene;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (!o || !("handle" in o)) continue;
    const i = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
    for (let e = 0; e < 8; e++) {
      const p = anwenden(o.platzierung, [e & 1 ? i.max[0] : i.min[0], e & 2 ? i.max[1] : i.min[1], e & 4 ? i.max[2] : i.min[2]]);
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], p[a]);
        max[a] = Math.max(max[a], p[a]);
      }
    }
  }
  return [...min, ...max].every(Number.isFinite) ? [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]] : [0, 0, 0];
}

// G für die Oberfläche: folgt der Maus
async function verschiebenFolgen(k: Kontext) {
  const z = k.zustand();
  let gewaehlt = z.auswahl.objekte.filter((id) => z.szene.objekte.has(id));
  const unter = mausObjekt.peek();
  if (gewaehlt.length === 0 && unter && beweglich(z.szene, unter)) gewaehlt = [unter];
  if (gewaehlt.length === 0) throw fehler(tr("Erst Objekte auswählen"));
  const ids = bewegteIds(z.szene, gewaehlt); // Gesperrtes nicht
  if (ids.length === 0) throw folgtFehler(z.szene, gewaehlt) ?? fehler(tr("Gesperrt – nichts zu verschieben"));
  const basis = greifpunktFangen(ids) ?? mausPunkt.peek() ?? (await unterseitenMitte(k, ids));
  const r = await bewegungFragen(k, {
    ids,
    basis,
    ebene: zugEbeneFuer(blickRichtung(), basis),
    griffAchse: null,
    feldAchsen: ACHSEN,
    zug: false,
    zahl: false,
    kopie: false,
    basisWahl: true,
    titel: tr("Verschieben"),
    kopieVon: gewaehlt,
  });
  if (!r) return;
  if (r.kopie) return kopieUebernehmen(k, gewaehlt, r.d);
  await imLaufUebernehmen(k, ids, r.d, gewaehlt);
}

// Umschalt+D für die Oberfläche: duplizieren, dann folgt die Kopie – ein Schritt
async function duplizierenFolgen(k: Kontext, dup: Ausfuehrung) {
  await dup(k);
  const z = k.zustand();
  const kopien = z.auswahl.objekte.filter((id) => z.szene.objekte.has(id));
  if (kopien.length === 0) return;
  const ids = bewegteIds(z.szene, kopien);
  if (ids.length === 0) return;
  const basis = mausPunkt.peek() ?? (await unterseitenMitte(k, ids));
  const r = await bewegungFragen(k, {
    ids,
    basis,
    ebene: zugEbeneFuer(blickRichtung(), basis),
    griffAchse: null,
    feldAchsen: ACHSEN,
    zug: false,
    zahl: false,
    kopie: null,
    basisWahl: true,
    titel: tr("Duplikat verschieben"),
    kopieVon: [],
  });
  if (!r) return; // nichts bewegt: die Kopie bleibt deckungsgleich (Schritt „Duplizieren“)
  await imLaufUebernehmen(k, ids, r.d, kopien, { name: schrittName(tr("Duplizieren und verschieben"), r.d), ersetzen: true });
}

// Anmelden – NACH grundwerkzeugeAnmelden (start.tsx): G und Duplizieren behalten ihre bisherige Ausführung für die
// Fernsteuerung, die Oberfläche bekommt die neuen Abläufe. transform.ziehen braucht den Katalog-Eintrag (intern).
let angemeldet = false;
export function ziehenAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(ZIEHEN_ID, ziehen);
  const g = befehl("transform.verschieben")?.ausfuehren;
  if (g) ausfuehrungSetzen("transform.verschieben", (k) => (k.quelle === "fern" ? g(k) : verschiebenFolgen(k)));
  const dup = befehl("bearbeiten.duplizieren")?.ausfuehren;
  if (dup) {
    duplizierenOriginal = dup;
    ausfuehrungSetzen("bearbeiten.duplizieren", (k) => (k.quelle === "fern" ? dup(k) : duplizierenFolgen(k, dup)));
  }
}
