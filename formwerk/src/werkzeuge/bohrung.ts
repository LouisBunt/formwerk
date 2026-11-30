import { entfernenMitElementen, kreiseIn } from "../skizze/skizze.ts";
import { minus, mal, punkt as skalar } from "./mathe.ts";
import { BohrungVorgabenSchema } from "../daten/schema.ts";
// Bohrungs-Assistent v1: normgerechte Löcher für Schrauben,
// Muttern und Einschmelzmuttern, Maße inklusive Zugaben (Abschnitt „Zugaben“ mit Startwerten, gemerkt in den
// Bohrungs-Vorgaben; Schalter „Zugaben aus (Normmaß)“ für Slicer mit eigenem Lochausgleich).
// Bedienung wie Plasticity (alles in der Befehlsleiste) mit den Optionen eines Fusion-Bohrungsdialogs:
//   Größe G · Typ T · Passung P · Gewindeart A · Ende D (durch Wand / durch alles / Tiefe) in der Leiste,
//   Seite U · Mutter N · Mutterform M · Tropfen O · Opferschicht S · Kreise K rechts (ort "seite"), darunter die
//   Zugaben (eingeklappt).
// Ablauf: Flächen anklicken (beliebig viele Orte, Klick auf ein gesetztes Loch oder ⌫ nimmt es weg – per Skript
// wird der Punkt abgelehnt, weg nur mit „zurueck“), Zahl tippen = Sacklochtiefe (gilt auch ohne Enter ab dem
// nächsten Klick), Enter übernimmt alles als EINEN Verlaufsschritt. Vorausgewählte Kreise werden zu Orten (ihre
// Mittelpunkte, konzentrische = ein Ort) und verschwinden im selben Schritt, außer „Kreise behalten“. Fang
// „Zentrum“ auf ein vorhandenes Loch setzt dort an (Senkung nachträglich; per Skript nur in der JSON-Form mit fang).
// Daneben geklickt, Tasche passt nicht in die Wand, Tiefe zu kurz …: k.ablehnen(grund) – der Befehl läuft mit
// unverändertem Zustand weiter, keine Fehler-Meldung (Skripte sehen die Ablehnung an der Anforderung; über
// befehl.ausfuehren mit Antwortliste bricht die Fern-Schicht dann ab, weiter geht es nur mit befehl.antworten).
// Geometrie: unveränderlicher Plan → Segmente (bohrgeometrie.ts) → Werkzeugkörper aus Kern-Anfragen im lokalen
// System des Körpers (Werkzeugbau: Cache, k.belegen, Eigentumsregel) → EIN Boolean für alle Löcher. Übernommen
// wird flach (Erzeuger, Merkmale und basis fallen weg – merkmale.ts) mit unveränderter Platzierung. Bohrungen sind
// in v1 nicht nachträglich bearbeitbar (Rückgängig + neu).

import { hilfslinien, vorschauErsetzt, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { Abbruch, type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type Punkt, type WahlGruppe, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import { ABSCHNITT_ZUGABEN, ZUGABE_FELD, zugabeFeld } from "../befehle/zugaben.ts";
import {
  GEWINDE_ARTEN,
  GROESSEN,
  type Groesse,
  groesseText,
  KOPF_TYPEN,
  LOCH_TYPEN,
  type LochMasse,
  type LochTyp,
  lochMasse,
  massInfo,
  massText,
  ohneZugaben,
  PASSUNG_NORM,
  PASSUNGEN,
  TYP_NAMEN,
  verfuegbar,
  zahl,
  type Zugabe,
  ZUGABE_NAMEN,
} from "../daten/normteile.ts";
import type { BohrungVorgaben } from "../daten/schema.ts";
import type { KoerperErgebnis, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type SzObjekt } from "../szene/szene.ts";
import type { NetzObjekt } from "../netz/objekte.ts";
import { netzBohren, netzKoerperDaten, netzOrt } from "./netzbohrung.ts";
import { bohrungMerken, einstellungen } from "../zustand/einstellungen.ts";
import {
  BohrFehler,
  type LochAufbau,
  lochAufbau,
  lochPunkt,
  type LochSystem,
  lochSystem,
  NEIGUNG_TROPFEN,
  type Punkt2,
  type Segment,
  sechseckPunkte,
  tropfenPunkte,
  UEBERSTAND,
  werkzeuge,
} from "./bohrgeometrie.ts";
import { type BohrOrt, type Koerper, KoerperCache, type KoerperDaten, kreisMitte, ortAusPunkt, ring } from "./bohrung-ort.ts";
import { type UeberLoch, wandUeberLoch } from "./bohrung-tiefe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { durchgangsTiefe, durchgangsTiefeRing, quaderAustritt, strahlTreffer, type Treffer } from "./strahl.ts";
import { verdraengtFreigeben, type Werkzeugbau, werkzeugbauFuer } from "./werkzeugbau.ts";
import { tr } from "../sprache/sprache.ts";

// ── Plan: unveränderlich, je Änderung neu (Vorschau.passtZu vergleicht per Identität) ─────────────────────

export interface PlanEingabe {
  ziel: Koerper | null; // Körper der gesetzten Löcher (null, solange keins gesetzt ist)
  daten: KoerperDaten | null; // Info und Netz des Ziels (lokal)
  vorgaben: Readonly<BohrungVorgaben>;
  tiefe: number | null; // Sacklochtiefe in mm; null = durch (vorgaben.ende)
  orte: readonly BohrOrt[];
  zugabe: Zugabe; // die wirksame (mit „Zugaben aus“: Normmaß)
}

export interface Loch {
  T: number; // Tiefe ab Fläche in mm (bei durch: der Austritt)
  durch: boolean;
  aufbau: LochAufbau;
}

export interface Plan extends Readonly<PlanEingabe> {
  readonly wirksam: Readonly<BohrungVorgaben>; // was gilt: beim Sackloch Seite „hier“ und keine Mutter
  readonly masse: LochMasse | null; // null: Kombination nicht in der Normtabelle (fehler sagt warum)
  readonly loecher: readonly Loch[]; // je Ort, solange kein Fehler
  readonly fehler: string | null;
  readonly hinweise: readonly string[]; // aus den Löchern (Opferschicht, Tropfen, „tiefer als die Wand“)
}

const istKopf = (t: LochTyp) => (KOPF_TYPEN as readonly LochTyp[]).includes(t);
const abstand = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Kreismitten so nah beieinander (mm, Welt) gelten als derselbe Ort – wie die Kreismitte am Loch in bohrung-tiefe.ts
const GLEICHE_MITTE_MM = 0.05;
const hatSeite = (t: LochTyp) => istKopf(t) || t === "mutter" || t === "einschmelz";
const mitMutter = (v: Readonly<BohrungVorgaben>) => v.typ === "mutter" || (istKopf(v.typ) && v.mutter);

export const normOptionen = (v: Readonly<BohrungVorgaben>) => ({ passung: v.passung, gewindeArt: v.gewindeArt, mutterFlach: v.mutterFlach, mitMutter: istKopf(v.typ) && v.mutter });

// Was am Austritt sitzt, bestimmt den Radius der Randstrahlen (strahl.ts durchgangsTiefeRing). Ein Tropfen reicht
// mit seiner Spitze bis r·√2 – an einer schrägen Austrittsfläche bliebe dort sonst Material stehen.
function austrittsRadius(m: LochMasse, v: Readonly<BohrungVorgaben>, aZ: number): number {
  const rs = m.schaft.d / 2;
  const r = v.seite !== "gegenueber" && !(istKopf(v.typ) && v.mutter) ? rs : Math.max(rs, (m.kopf?.d ?? 0) / 2, (m.mutter?.e ?? 0) / 2, (m.einsatz?.d ?? 0) / 2);
  const tropfen = m.typ !== "gewinde" && (v.tropfen === "an" || (v.tropfen === "auto" && Math.abs(aZ) < NEIGUNG_TROPFEN));
  return tropfen ? r * Math.SQRT2 : r;
}

// Strahltests je Ort merken: Plan und Vorschau werden bei jeder Option und jedem getippten Zeichen neu gebaut,
// der Ort (und das Netz seines Körpers) bleibt dabei derselbe
const strahlCache = new WeakMap<BohrOrt, Map<string, unknown>>();
function gemerkt<T>(ort: BohrOrt, schluessel: string, f: () => T): T {
  let m = strahlCache.get(ort);
  if (!m) strahlCache.set(ort, (m = new Map()));
  if (!m.has(schluessel)) m.set(schluessel, f());
  return m.get(schluessel) as T;
}

// Überstand der Werkzeuge vor der Fläche (mm): Kegelsenkung und Einführfase laufen dort mit
// 45° weiter – mit 0,5 mm fräste der Kegel eine Kerbe in eine Wand, die bis 0,5 mm neben dem Senkungsrand steht
const UEBERSTAND_EINTRITT = 0.1;

// Getippte Sacklochtiefe kürzer als der Einsatz? Geprüft gegen seine Länge (passt gerade), empfohlen die Tasche
// (Länge + Platz für die Schmelze) – Meldung und Prüfung nennen dieselbe Grenze
export function einsatzZuKurz(m: LochMasse | null, t: number): string | null {
  if (!m?.einsatz || t >= m.einsatz.laenge - 1e-9) return null;
  const { laenge, tiefe } = m.einsatz;
  return tr`Tiefe ${zahl(t)} mm ist kürzer als der Einsatz (${zahl(laenge)} mm) – mindestens ${zahl(laenge)} mm tippen, besser ${zahl(tiefe)} mm (Platz für die Schmelze)`;
}

// Ein Loch an einem Ort: Tiefe per Strahl gegen das Netz (durch) bzw. getippt (Sackloch), dann die Segmente.
// Wirft BohrFehler, wenn es so nicht geht (Tasche tiefer als die Wand, Gegenseite bei Sackloch …).
// Beginnt die Achse über einem vorhandenen Loch (Senkung nachträglich), misst bohrung-tiefe.ts die Wand daneben.
export function lochBerechnen(m: LochMasse, ort: BohrOrt, v: Readonly<BohrungVorgaben>, tiefe: number | null, daten: KoerperDaten): Loch {
  const s = ort.sys.massstab;
  const hinweise: string[] = [];
  let T: number;
  let ueA = UEBERSTAND;
  let durch = tiefe === null;
  const rA = austrittsRadius(m, v, ort.sys.aZ) * s;
  const ueberLoch = () => gemerkt<UeberLoch>(ort, `ueberLoch|${rA}`, () => wandUeberLoch(daten.netz, daten.info.kanten, ort.sys, rA));
  const wand = (art: "wand" | "alles") => {
    if (art === "wand") {
      const u = ueberLoch();
      if (u && "fehler" in u) throw new BohrFehler(u.fehler);
      if (u) return { tiefe: u.tiefe / s, ueberstand: u.ueberstand / s };
    }
    const d = gemerkt(ort, `${art}|${rA}`, () => durchgangsTiefeRing(daten.netz, ort.sys, rA, art));
    if (d) return { tiefe: d.tiefe / s, ueberstand: d.ueberstand / s };
    // Kein Austritt auf der Achse (offenes Netz; „durch alles“ über einem Loch, unter dem nichts mehr kommt): Hüllquader
    const q = quaderAustritt(daten.info.min, daten.info.max, ort.sys.ursprung, ort.sys.achse);
    return q === null ? null : { tiefe: q / s, ueberstand: UEBERSTAND };
  };
  if (tiefe === null) {
    const d = wand(v.ende);
    if (!d || !(d.tiefe > 1e-6)) throw new BohrFehler(tr("Kein Austritt gefunden – hier geht keine durchgehende Bohrung (Tiefe tippen)"));
    T = d.tiefe;
    ueA = d.ueberstand;
  } else {
    T = tiefe;
    const kurz = einsatzZuKurz(m, T);
    if (kurz) throw new BohrFehler(kurz);
    // Sackloch bis zur Wand oder tiefer: durchbohren statt eines Grundes genau in der Gegenfläche (Boolean-Falle).
    // Über einem vorhandenen Loch zählt die Wand daneben; lässt sie sich nicht messen, bleibt es beim Getippten.
    const u = ueberLoch();
    const austritt = u ? ("fehler" in u ? null : u) : gemerkt(ort, "achse", () => durchgangsTiefe(strahlTreffer(daten.netz, ort.sys.ursprung, ort.sys.achse), "wand", daten.netz.toleranz));
    if (austritt && tiefe * s >= austritt.tiefe - 1e-6) {
      const d = wand("wand")!;
      T = d.tiefe;
      ueA = d.ueberstand;
      durch = true;
      hinweise.push(tr`Tiefe ${zahl(tiefe)} mm reicht durch die Wand (${zahl(T)} mm) – durchgehend gebohrt`);
    }
  }
  const optionen = {
    T,
    durch,
    aZ: ort.sys.aZ,
    ueberstand: UEBERSTAND_EINTRITT,
    seite: hatSeite(v.typ) ? v.seite : "hier",
    tropfen: v.tropfen,
    opferschicht: v.opferschicht,
    ueberstandAustritt: ueA,
  } as const;
  let aufbau = lochAufbau(m, optionen);
  if (tiefe === null && v.ende === "alles") {
    const treffer = gemerkt(ort, "achsTreffer", () => strahlTreffer(daten.netz, ort.sys.ursprung, ort.sys.achse));
    const w = waendeAlles(treffer, s, T, ueberLoch());
    if (w) {
      taschenInWaenden(m, aufbau, T, w);
      if (opferInLuft(aufbau, T, w)) {
        aufbau = lochAufbau(m, { ...optionen, opferschicht: false });
        hinweise.push(OPFER_WEG);
      }
    }
  }
  return { T, durch, aufbau: hinweise.length ? { ...aufbau, hinweise: [...hinweise, ...aufbau.hinweise] } : aufbau };
}

// „Durch alles“ quert im Hohlkörper mehrere Wände, lochAufbau kennt aber nur den letzten Austritt T und prüft die
// Taschen gegen ihn. Jede Tasche muss in IHRE Wand passen: am Eintritt in die angeklickte (erster Austritt der
// Achse, über einem vorhandenen Loch daneben gemessen), am Austritt in die letzte (T minus letzter Eintritt).
// Sonst bräche sie still in den Hohlraum durch – Kopf ohne Auflage, Mutter ohne Halt, Opferschicht in der Luft.
// Alle Werte in mm ab der angeklickten Fläche; null: nur eine Wand auf der Achse (dann prüft lochAufbau richtig).
export interface Waende {
  eintritt: number | string; // Dicke der angeklickten Wand – oder warum sie sich neben dem Loch nicht messen ließ
  austritt: number; // Dicke der letzten Wand
  luftBis: number; // hier beginnt hinter der angeklickten Wand das nächste Material
  luftAb: number; // hier endet vor der letzten Wand das Material davor
}

export function waendeAlles(treffer: readonly Treffer[], massstab: number, T: number, ueber: UeberLoch): Waende | null {
  const eps = 1e-4;
  const t = (h: Treffer) => h.t / massstab;
  const erster = treffer.find((h) => h.austritt);
  const eintritt = ueber ? ("fehler" in ueber ? ueber.fehler : ueber.tiefe / massstab) : erster ? t(erster) : null;
  if (eintritt === null) return null; // offenes Netz o. Ä.: nichts Belastbares
  const ab = typeof eintritt === "number" ? eintritt : 0;
  const eintritte = treffer.filter((h) => !h.austritt && t(h) > ab + eps && t(h) < T - eps);
  const letzter = eintritte.at(-1);
  if (!letzter) return null;
  const davor = treffer.filter((h) => h.austritt && t(h) < t(letzter) - eps).at(-1);
  return { eintritt, austritt: T - t(letzter), luftBis: t(eintritte[0]), luftAb: Math.max(ab, davor ? t(davor) : 0) };
}

const OPFER_WEG = tr("Opferschicht weggelassen – die Wand unter der Tasche ist dünner als eine Schicht");
const TASCHEN_NAME = { kopf: tr("Kopfsenkung"), mutter: tr("Mutterfalle"), einsatz: tr("Einsatztasche") } as const;

// Taschen-Segmente am Eintritt beginnen vor der Fläche (von < 0), die der Gegenseite sind an T gespiegelt (bis > T).
// Kopf und Mutter brauchen Wand hinter sich (Schaft danach); der Einsatz muss hineinpassen und darf durch seine
// Wand gehen, wenn dahinter Luft ist (wie „durchgehend“ in lochAufbau).
export function taschenInWaenden(m: LochMasse, a: LochAufbau, T: number, w: Waende): void {
  for (const sg of a.segmente) {
    if (sg.rolle !== "kopf" && sg.rolle !== "mutter" && sg.rolle !== "einsatz") continue;
    const ein = sg.von < 0;
    const tiefe = ein ? sg.bis : T - sg.von;
    const wand = ein ? w.eintritt : w.austritt;
    if (typeof wand === "string") throw new BohrFehler(wand);
    const wo = ein ? tr("an der Fläche") : tr("am Austritt");
    const name = sg.rolle === "kopf" && sg.form === "kegel" ? tr("Kegelsenkung") : TASCHEN_NAME[sg.rolle];
    if (sg.rolle === "einsatz") {
      const l = m.einsatz?.laenge ?? 0;
      if (wand < l - 1e-9) throw new BohrFehler(tr`Der Einsatz (${zahl(l)} mm) ist länger als die Wand ${wo} (${zahl(wand)} mm)`);
      const luft = ein ? tiefe < w.luftBis - 1e-3 : T - tiefe > w.luftAb + 1e-3;
      if (tiefe > wand - 1e-9 && !luft)
        throw new BohrFehler(tr`${name} (${zahl(tiefe)} mm) reicht durch die Wand ${wo} (${zahl(wand)} mm) bis ins nächste Material${ein ? tr(" – „Durch Wand“ wählen") : ""}`);
    } else if (tiefe >= wand - 1e-9)
      throw new BohrFehler(tr`${name} (${zahl(tiefe)} mm) ist so tief wie die Wand ${wo} (${zahl(wand)} mm) oder tiefer – sie bräche in den Hohlraum durch`);
  }
}

// Opferschicht hinter einer Tasche, die den Rest ihrer Wand ausfüllt: Der Schaft begänne (bzw. endete) erst im
// Hohlraum, die „Schicht“ wäre die ganze Restwand – wie in lochAufbau dann ohne Opferschicht bohren
export function opferInLuft(a: LochAufbau, T: number, w: Waende): boolean {
  if (!a.opferschicht) return false;
  const schaft = a.segmente.find((sg) => sg.rolle === "schaft");
  if (!schaft) return false;
  const vorn = typeof w.eintritt === "number" && schaft.von > 0 && schaft.von >= w.eintritt - 1e-6;
  const hinten = schaft.bis < T && schaft.bis <= T - w.austritt + 1e-6;
  return vorn || hinten;
}

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Gegenüber und Mutterfalle gehen nur bei durchgehender Bohrung: beim Sackloch gelten „hier“ und „ohne“,
// die gemerkte Wahl bleibt für den nächsten Durchgang stehen (sonst lehnte jeder Klick nach „Tiefe“ ab)
export const wirksam = (v: Readonly<BohrungVorgaben>, tiefe: number | null): Readonly<BohrungVorgaben> =>
  tiefe === null || (v.seite === "hier" && !v.mutter) ? v : { ...v, seite: "hier", mutter: false };

export function planBauen(e: PlanEingabe): Plan {
  const w = wirksam(e.vorgaben, e.tiefe);
  let masse: LochMasse | null = null;
  let fehler: string | null = null;
  const loecher: Loch[] = [];
  const hinweise = new Set<string>();
  try {
    masse = lochMasse(w.groesse, w.typ, normOptionen(w), e.zugabe);
  } catch (f) {
    fehler = fehlerText(f);
  }
  if (masse && e.orte.length && e.daten) {
    for (const [i, ort] of e.orte.entries()) {
      try {
        const l = lochBerechnen(masse, ort, w, e.tiefe, e.daten);
        loecher.push(l);
        for (const h of l.aufbau.hinweise) hinweise.add(h);
      } catch (f) {
        fehler = `${e.orte.length > 1 ? tr`Loch ${i + 1}: ` : ""}${fehlerText(f)}`;
        break;
      }
    }
  }
  return Object.freeze({ ...e, wirksam: w, masse, loecher: fehler ? [] : loecher, fehler, hinweise: [...hinweise] });
}

// Gleiche Eingabe → derselbe Plan: eine abgelehnte Antwort oder eine Wahl ohne Wirkung rechnet nicht neu
export function gleicheEingabe(a: PlanEingabe, b: PlanEingabe): boolean {
  return (
    a.ziel === b.ziel &&
    a.daten === b.daten &&
    a.tiefe === b.tiefe &&
    a.orte.length === b.orte.length &&
    a.orte.every((o, i) => o === b.orte[i]) &&
    JSON.stringify(a.vorgaben) === JSON.stringify(b.vorgaben) &&
    JSON.stringify(a.zugabe) === JSON.stringify(b.zugabe)
  );
}

// „Bohrung 3× M3 Senkkopf“ – Name des Verlaufsschritts
export function verlaufsName(v: Readonly<BohrungVorgaben>, anzahl: number): string {
  const typ = v.typ === "gewinde" ? (v.gewindeArt === "eindrehen" ? tr("Eindrehloch") : tr("Kernloch")) : TYP_NAMEN[v.typ];
  const mutter = istKopf(v.typ) && v.mutter ? tr(" mit Mutter") : "";
  return tr`Bohrung ${anzahl > 1 ? `${anzahl}× ` : ""}${groesseText(v.groesse)} ${typ}${mutter}`;
}

// Flächenfarben über die Historie des Booleans nachführen – allgemein in merkmale.ts (tagsNachfuehren)
export { farbenNachfuehren } from "./merkmale.ts";

// Vorschlag, wenn „Tiefe“ ohne Zahl gewählt wird: Einsatz = seine Tasche, sonst Platz für Kopf/Mutter + 1,5·d
function tiefeVorschlag(m: LochMasse | null, v: Readonly<BohrungVorgaben>): number {
  if (m?.einsatz) return m.einsatz.tiefe;
  const d = Number(v.groesse.slice(1));
  const taschen = (m?.kopf?.tiefe ?? 0) + (m?.mutter?.tiefe ?? 0);
  return Math.round(Math.max(2 * d, taschen + 1.5 * d) * 2) / 2;
}

// ── Anforderung: Gruppen, Info, Hinweis ─────────────────────────────────────────────────────────────────

function gruppenAus(p: Plan, kreise: boolean, kreiseBehalten: boolean): WahlGruppe[] {
  const v = p.wirksam;
  const opt = normOptionen(v);
  const masseText = (g: Groesse, t: LochTyp, o = opt) => {
    try {
      return massText(lochMasse(g, t, o, p.zugabe));
    } catch (e) {
      return fehlerText(e);
    }
  };
  const gruppen: WahlGruppe[] = [
    {
      id: "groesse",
      name: tr("Größe"),
      taste: "g",
      optionen: GROESSEN.map((g) => {
        const frei = verfuegbar(g, v.typ, opt);
        return { wert: g, name: groesseText(g), an: g === v.groesse, hinweis: frei ? masseText(g, v.typ) : tr`${TYP_NAMEN[v.typ]} ${groesseText(g)} gibt es nicht in der Normtabelle`, ...(!frei && { gesperrt: true }) };
      }),
    },
    {
      id: "typ",
      name: tr("Typ"),
      taste: "t",
      kompakt: true,
      optionen: LOCH_TYPEN.map((t) => {
        const frei = verfuegbar(v.groesse, t, { ...opt, mitMutter: istKopf(t) && v.mutter });
        return { wert: t, name: TYP_NAMEN[t], an: t === v.typ, hinweis: frei ? masseText(v.groesse, t, { ...opt, mitMutter: istKopf(t) && v.mutter }) : tr`${TYP_NAMEN[t]} ${groesseText(v.groesse)} gibt es nicht in der Normtabelle`, ...(!frei && { gesperrt: true }) };
      }),
    },
  ];
  if (v.typ === "gewinde")
    gruppen.push({
      id: "gewindeArt",
      name: tr("Gewinde"),
      taste: "a",
      optionen: GEWINDE_ARTEN.map((a) => ({
        wert: a,
        name: a === "schneiden" ? tr("Schneiden") : tr("Eindrehen"),
        an: a === v.gewindeArt,
        hinweis: a === "schneiden" ? tr("Kernloch nach ISO 2306, Gewinde mit dem Gewindebohrer schneiden") : tr("Schraube direkt ins Plastik drehen (Startwert der Messung mit 0,4er-Düse)"),
      })),
    });
  else
    gruppen.push({
      id: "passung",
      name: tr("Passung"),
      taste: "p",
      optionen: PASSUNGEN.map((q) => {
        const stufe = PASSUNG_NORM[q];
        let hinweis = `ISO 273 ${stufe}`;
        try {
          const m = lochMasse(v.groesse, v.typ, { ...opt, passung: q }, p.zugabe);
          hinweis = tr`ISO 273 ${stufe} ${zahl(m.schaft.norm)} → Ø${zahl(m.schaft.d)} mit Zugabe`;
        } catch {
          /* Hinweis ohne Zahl */
        }
        return { wert: q, name: stufe[0].toUpperCase() + stufe.slice(1), an: q === v.passung, hinweis };
      }),
    });
  const ende = p.tiefe !== null ? "tiefe" : v.ende;
  gruppen.push({
    id: "ende",
    name: tr("Ende"),
    taste: "d",
    optionen: [
      { wert: "wand", name: tr("Durch Wand"), an: ende === "wand", hinweis: tr("Durchgehend bis zur nächsten Fläche – im Hohlkörper nur durch die angeklickte Wand") },
      { wert: "alles", name: tr("Durch alles"), an: ende === "alles", hinweis: tr("Durch den ganzen Körper bis zum letzten Austritt") },
      { wert: "tiefe", name: tr("Tiefe"), an: ende === "tiefe", hinweis: tr("Sackloch mit flachem Grund – Tiefe im Feld tippen") },
    ],
  });
  if (hatSeite(v.typ))
    gruppen.push({
      id: "seite",
      name: tr("Seite"),
      taste: "u",
      ort: "seite",
      optionen: [
        { wert: "hier", name: tr("Hier"), an: v.seite === "hier", hinweis: tr("Kopf, Mutter bzw. Einsatz an der angeklickten Fläche") },
        {
          wert: "gegenueber",
          name: tr("Gegenüber"),
          an: v.seite === "gegenueber",
          hinweis: p.tiefe !== null ? tr("Nur bei durchgehender Bohrung") : tr("Kopf, Mutter bzw. Einsatz auf der Austrittsseite"),
          ...(p.tiefe !== null && { gesperrt: true }),
        },
      ],
    });
  if (istKopf(v.typ))
    gruppen.push({
      id: "mutter",
      name: tr("Mutter"),
      taste: "n",
      ort: "seite",
      optionen: [
        { wert: "ohne", name: tr("Ohne"), an: !v.mutter },
        { wert: "mit", name: tr("Mit Mutterfalle"), an: v.mutter, hinweis: p.tiefe !== null ? tr("Nur bei durchgehender Bohrung") : tr("Sechskant-Tasche auf der anderen Seite als der Kopf"), ...(p.tiefe !== null && { gesperrt: true }) },
      ],
    });
  if (mitMutter(v))
    gruppen.push({
      id: "mutterform",
      name: tr("Mutterform"),
      taste: "m",
      ort: "seite",
      optionen: [
        { wert: "standard", name: "ISO 4032", an: !v.mutterFlach, hinweis: tr("Sechskantmutter, normale Höhe") },
        { wert: "flach", name: tr("ISO 4035 flach"), an: v.mutterFlach, hinweis: tr("Flache Sechskantmutter") },
      ],
    });
  if (v.typ !== "gewinde")
    gruppen.push({
      id: "tropfen",
      name: tr("Tropfen"),
      taste: "o",
      ort: "seite",
      optionen: [
        { wert: "auto", name: tr("Auto"), an: v.tropfen === "auto", hinweis: tr("Tropfenform, wenn die Achse flacher als 45° liegt (waagerechte Löcher drucken ohne Stützen)") },
        { wert: "an", name: tr("An"), an: v.tropfen === "an" },
        { wert: "aus", name: tr("Aus"), an: v.tropfen === "aus" },
      ],
    });
  if (hatSeite(v.typ))
    gruppen.push({
      id: "opferschicht",
      name: tr("Opferschicht"),
      taste: "s",
      ort: "seite",
      optionen: [
        { wert: "auto", name: tr("Auto"), an: v.opferschicht, hinweis: tr`Eine dünne Schicht (${zahl(p.zugabe.opferschicht)} mm) über Taschen, die zum Boden zeigen – nach dem Druck durchstechen` },
        { wert: "aus", name: tr("Aus"), an: !v.opferschicht },
      ],
    });
  if (kreise)
    gruppen.push({
      id: "kreise",
      name: tr("Kreise"),
      taste: "k",
      ort: "seite",
      optionen: [
        { wert: "entfernen", name: tr("Entfernen"), an: !kreiseBehalten, hinweis: tr("Die vorausgewählten Kreise verschwinden mit dem Bohren (ein Schritt)") },
        { wert: "behalten", name: tr("Kreise behalten"), an: kreiseBehalten },
      ],
    });
  return gruppen;
}

function infoAus(p: Plan, zugabenAus: boolean): InfoZeile[] {
  const info: InfoZeile[] = [];
  if (p.fehler) info.push({ name: tr("Fehler"), wert: p.fehler });
  if (p.masse) info.push(...massInfo(p.masse));
  const l = p.loecher[0];
  const ende = p.tiefe !== null && !l?.durch ? tr`Sackloch ${zahl(p.tiefe)} mm` : p.wirksam.ende === "alles" ? tr("durch alles") : tr("durch die Wand");
  info.push({ name: tr("Ende"), wert: l ? `${ende} (${zahl(l.T)} mm${p.loecher.length > 1 ? tr(" beim ersten Loch") : ""})` : ende });
  info.push({ name: tr("Löcher"), wert: String(p.orte.length) });
  if (zugabenAus) info.push({ name: tr("Zugaben"), wert: tr("aus – Normmaße (Slicer gleicht Löcher aus)") });
  for (const h of p.hinweise) info.push({ name: tr("Hinweis"), wert: h });
  return info;
}

// Ohne Lochzahl (die steht in der Info): ein neuer Hinweis setzt das Tiefe-Feld zurück (Kopf.tsx feldSchluessel),
// jeder weitere Klick verwürfe sonst Getipptes
function hinweisAus(p: Plan): string {
  const v = p.wirksam;
  const was = `${groesseText(v.groesse)} ${v.typ === "gewinde" ? (v.gewindeArt === "eindrehen" ? tr("Eindrehloch") : tr("Kernloch")) : TYP_NAMEN[v.typ]}`;
  if (!p.orte.length) return tr`Bohrung ${was}: ebene Fläche anklicken – mehrere Stellen möglich`;
  return tr`Bohrung ${was}: weitere Stellen anklicken, Enter übernimmt, ⌫ entfernt das letzte`;
}

// Querschnitt eines Segments bei Tiefe t (Lochkoordinaten u/v in mm), geschlossen
function querschnitt(sg: Segment, t: number): Punkt2[] {
  const kreis = (r: number): Punkt2[] => Array.from({ length: 49 }, (_, i) => [r * Math.cos((i / 48) * 2 * Math.PI), r * Math.sin((i / 48) * 2 * Math.PI)]);
  switch (sg.form) {
    case "zylinder":
      return kreis(sg.r);
    case "kegel":
      return kreis(sg.r1 + ((sg.r2 - sg.r1) * (t - sg.von)) / (sg.bis - sg.von));
    case "sechskant": {
      const p = sechseckPunkte(sg.sw, sg.drehung);
      return [...p, p[0]];
    }
    case "tropfen": {
      const p = tropfenPunkte(sg.r);
      return [...p, p[0]];
    }
  }
}

// Werkzeugkörper als Drahtmodell (Welt, Hilfslinien ohne Tiefentest – „durchsichtig“): je Segment der
// Querschnitt an beiden Enden (auf das Material gekürzt) und vier Mantellinien; ohne Plan nur der Schaftring
function drahtmodell(sys: LochSystem, loch: Loch): Vec3[][] {
  const linien: Vec3[][] = [];
  for (const sg of loch.aufbau.segmente) {
    const [t0, t1] = [Math.max(sg.von, 0), Math.min(sg.bis, loch.T)];
    if (!(t1 > t0)) continue;
    const a = querschnitt(sg, t0);
    const b = querschnitt(sg, t1);
    linien.push(a.map(([u, v]) => lochPunkt(sys, u, v, t0)), b.map(([u, v]) => lochPunkt(sys, u, v, t1)));
    const n = a.length - 1;
    for (let k = 0; k < 4; k++) {
      const i = Math.round((k * n) / 4) % n;
      linien.push([lochPunkt(sys, a[i][0], a[i][1], t0), lochPunkt(sys, b[i][0], b[i][1], t1)]);
    }
  }
  return linien;
}

// Hilfslinien je gesetztem Loch: Drahtmodell der Werkzeuge und die Achse bis zum Ende
function orteLinien(p: Plan): Vec3[][] {
  const m = p.masse;
  if (!m) return [];
  const linien: Vec3[][] = [];
  for (const [i, o] of p.orte.entries()) {
    const loch = p.loecher[i];
    if (!loch) {
      linien.push(ring(o.welt, m.schaft.d / 2)); // Plan mit Fehler: wenigstens zeigen, wo das Loch säße
      continue;
    }
    linien.push(...drahtmodell(o.welt, loch), [lochPunkt(o.welt, 0, 0, -UEBERSTAND_EINTRITT), lochPunkt(o.welt, 0, 0, loch.T)]);
  }
  return linien;
}

// ── Kern: Werkzeugkörper und Boolean ──────────────────────────────────────────────────────────────────────

// Werkzeuge baut der Werkzeugbau (werkzeugbau.ts) mit Teil-Cache je Befehlslauf: gleiche Werkzeuge (gleiche
// Segmente am gleichen Ort) nur einmal, Zwischenstände (Tropfen: Kurven, Region) gleich wieder frei, alles belegt
// (k.belegen) und am Laufende nach der Eigentumsregel freigegeben.
// Alle Löcher des Plans in EINEM Boolean vom Ziel (lokal, ohne einbacken) abziehen. Die Sitzung hält die Werkzeuge,
// bis der Boolean sie verbraucht hat – so verdrängt sie der Cache nicht dazwischen.
async function planRechnen(k: Kontext, wb: Werkzeugbau, p: Plan): Promise<KoerperErgebnis> {
  if (!p.ziel || p.fehler || !p.loecher.length) throw new BohrFehler(p.fehler ?? tr("Noch kein Loch gesetzt"));
  const ws = p.loecher.flatMap((l, i) => werkzeuge(l.aufbau.segmente, p.orte[i].sys));
  const s = wb.sitzung();
  try {
    const hs = await Promise.all(ws.map((w) => s.werkzeug(w)));
    const r = await k.kern.anfrage("boolean", { art: "abziehen", ziel: p.ziel.handle, werkzeuge: hs }, { signal: k.signal });
    k.belegen(r.koerper);
    return r;
  } finally {
    s.abgeben();
  }
}

const istAbbruch = (e: unknown, k: Kontext) => k.signal.aborted || e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen";

const ZIEL_AUSBLENDEN = false;

// ── Der Befehl ─────────────────────────────────────────────────────────────────────────────────────────────

async function bohrung(k: Kontext) {
  const cache = new KoerperCache(k);
  const wb = werkzeugbauFuer(k);
  const gemerkt = k.quelle === "nutzer" || k.vorgaben === "zuletzt";
  const basis = gemerkt ? einstellungen.peek().bohrung : BohrungVorgabenSchema.parse({});
  const vorgaben: BohrungVorgaben = { ...basis, zugabe: { ...basis.zugabe } };
  let tiefe: number | null = null; // nicht gemerkt: jeder Start ist „durch“
  let orte: BohrOrt[] = [];
  let ziel: Koerper | null = null;
  let daten: KoerperDaten | null = null;
  let kreiseBehalten = false;
  let kreiseDa = false;
  let netzZiel: NetzObjekt | null = null; // die Löcher gehen in diesen Netzkörper (ziel ist dann sein Stellvertreter)

  const wirksameZugabe = (): Zugabe => (vorgaben.zugabenAus ? ohneZugaben(vorgaben.zugabe) : { ...vorgaben.zugabe });
  const eingabe = (t: number | null = tiefe): PlanEingabe => ({ ziel, daten, vorgaben: { ...vorgaben, zugabe: { ...vorgaben.zugabe } }, tiefe: t, orte: [...orte], zugabe: wirksameZugabe() });

  // Vorauswahl: Kreis-Kurven auf Körperflächen werden zu Orten (ihre Mittelpunkte). Konzentrische Kreise (Senkung
  // und Schaft angezeichnet) sind EIN Ort – sonst hieße der Schritt „2×“ und das Werkzeug ginge doppelt in den
  // Boolean; verschwinden sollen sie trotzdem alle. Gründe aller Kreise, die nicht passen, kommen gesammelt an
  // (ohne offene Frage überschriebe jedes k.ablehnen das vorige).
  const z0 = k.zustand();
  const gruende: string[] = [];
  // Kandidaten: freie Kreis-Kurven und die Kreise gewählter Skizzen (mit gewählten Elementen nur diese)
  const kandidaten: { verweis: string; name: string; mitte: () => Promise<Vec3 | null> }[] = [];
  for (const id of z0.auswahl.objekte) {
    const kr = z0.szene.objekte.get(id);
    if (kr?.art === "kurve") kandidaten.push({ verweis: kr.id, name: kr.name, mitte: () => kreisMitte(k, kr) });
    else if (kr?.art === "skizze") {
      const nur = z0.auswahl.teile.filter((t) => t.objekt === id && t.art === "element").map((t) => t.tag);
      for (const c of kreiseIn(kr, nur.length ? new Set(nur) : undefined)) kandidaten.push({ verweis: c.verweis, name: c.name, mitte: async () => c.mitte });
    }
  }
  for (const kr of kandidaten) {
    const mitte = await kr.mitte();
    if (!mitte) continue; // Rechteck, Linie …: gehört nicht zur Bohrung
    const r = await ortAusPunkt(k, cache, { p: mitte }, ziel?.id);
    if ("grund" in r) {
      gruende.push(tr`Kreis „${kr.name}“: ${r.grund}`);
      continue;
    }
    ziel = r.ziel;
    kreiseDa = true;
    const gleich = orte.findIndex((o) => abstand(o.welt.ursprung, r.ort.welt.ursprung) < GLEICHE_MITTE_MM);
    if (gleich >= 0) orte[gleich] = { ...orte[gleich], kreise: [...(orte[gleich].kreise ?? []), kr.verweis] };
    else orte.push({ ...r.ort, kreise: [kr.verweis] });
  }
  if (gruende.length) k.ablehnen(gruende.join("; "));
  if (ziel) daten = await cache.holen(ziel.handle);

  const v = new Vorschau<Plan, KoerperErgebnis>(
    (p) => planRechnen(k, wb, p),
    (e) => void verdraengtFreigeben(k, [e.koerper]), // überholte Vorschau: Eigentumsregel, nie direkt freigeben (K0)
  );
  v.onAenderung = (s) => {
    vorschauKoerper.value = s.ergebnis?.koerper ?? null;
    if (s.fehler && !s.veraltet && !k.signal.aborted) meldung.value = { text: tr`Vorschau: ${s.fehler.message} – ⌫ entfernt das letzte Loch`, art: "info" };
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    vorschauErsetzt.value = null;
    vorschauMatrix.value = null;
    hilfslinien.value = [];
  });

  // Vorschau eines Plans zeigen: Ergebnis als Vorschau-Körper, Werkzeuge als Drahtmodell (Hilfslinien)
  let linien: Vec3[][] = [];
  let gesetzt: Plan | null = null; // zuletzt an die Vorschau gegeben
  const vorschauSetzen = (p: Plan) => {
    if (p === gesetzt) return;
    gesetzt = p;
    if (!netzZiel) v.setze(p); // Netzkörper: nur das Drahtmodell der Werkzeuge (kein Kern-Handle für die Vorschau)
  };
  // Das Ziel bleibt sichtbar: die Ansicht trifft ausgeblendete Körper nicht (ansicht2 treffer), weitere Klicks
  // gingen sonst durch ihn hindurch aufs Bett – und bohrten von unten. Die Vorschau liegt damit deckungsgleich
  // über dem undurchsichtigen Ziel (ansicht2: Deckkraft 0,85, derselbe polygonOffset wie Körper) und zeigt kaum
  // mehr als die neuen Kanten; die Löcher selbst zeigt nur das Drahtmodell der Werkzeuge. Offen:
  // Sobald die Ansicht das Vorschau-Netz als ersetzten Körper trifft, ZIEL_AUSBLENDEN = true.
  const zeigen = (p: Plan) => {
    vorschauErsetzt.value = ZIEL_AUSBLENDEN ? (p.ziel?.id ?? null) : null;
    vorschauMatrix.value = p.ziel?.platzierung ?? null; // lokal gerechnet → wie der Körper platzieren
    if (!p.orte.length) {
      v.verwerfen();
      gesetzt = null;
      vorschauKoerper.value = null;
    } else if (!p.fehler) vorschauSetzen(p); // mit Fehler bleibt die letzte gültige Vorschau stehen
    linien = orteLinien(p);
    hilfslinien.value = linien;
  };

  // Getippte, noch nicht bestätigte Tiefe (beiEingabe; null = Feld leer, undefined = Feld zeigt `tiefe`). Ein
  // Klick übernimmt sie (Plasticity: Getipptes bleibt stehen, die Vorschau zeigte es schon). Die Ansicht setzt das
  // Feld auf `tiefe` zurück, sobald Hinweis oder Gruppenwahl wechseln (Kopf.tsx feldSchluessel) – dann gilt es nicht mehr.
  let feld: number | null | undefined;
  let feldStand = "";
  let vorher: Plan | null = null;
  for (;;) {
    const neu = eingabe();
    const plan: Plan = vorher && gleicheEingabe(neu, vorher) ? vorher : planBauen(neu);
    vorher = plan;
    zeigen(plan);
    let getippt: Plan | null = null; // Vorschau des gerade getippten Werts (beiEingabe)
    const gruppen = gruppenAus(plan, kreiseDa, kreiseBehalten);
    const hinweis = hinweisAus(plan);
    const stand = `${hinweis}|${gruppen.map((g) => `${g.id}=${g.optionen.find((o) => o.an)?.wert ?? ""}`).join()}`;
    if (stand !== feldStand) [feld, feldStand] = [undefined, stand];
    const frage: Omit<Anforderung, "beantworten"> = {
      hinweis,
      punkt: true,
      // Leeres Feld + Enter übernimmt `tiefe` (fertig) – der Platzhalter sagt, was dann gilt
      felder: [{ id: "Tiefe", name: tr("Tiefe"), einheit: "mm", ...(tiefe === null ? { platzhalter: "durch" } : { wert: tiefe, platzhalter: tr`Sackloch ${zahl(tiefe)}` }) }, ...zugabeFelder(vorgaben)],
      fertigErlaubt: orte.length > 0,
      gruppen,
      // rueckgaengig: Strg+Z im Befehl nimmt das letzte Loch weg (Befehls-Undo), statt die Bohrung abzubrechen
      ...(orte.length > 0 && { wahl: [{ wert: "zurueck", name: tr("Letztes Loch weg"), taste: "Rücktaste" }], rueckgaengig: "zurueck" }),
      info: infoAus(plan, vorgaben.zugabenAus),
      fang: ["Zentrum"], // sprache: fest
      beiBewegung: (q: Punkt) => {
        const m = plan.masse;
        if (!m || !q.normale || !q.objekt) return void (hilfslinien.value = linien);
        const sys = lochSystem(q.p, q.normale);
        const aussen = Math.max((m.kopf?.d ?? 0) / 2, (m.mutter?.e ?? 0) / 2, (m.einsatz?.d ?? 0) / 2);
        hilfslinien.value = [...linien, ring(sys, m.schaft.d / 2), ...(aussen > 0 ? [ring(sys, aussen)] : []), [q.p, lochPunkt(sys, 0, 0, 3 * m.schaft.d)]];
      },
      // Getippte Tiefe gleich in der Vorschau (Plasticity); leer oder ungültig → wieder der Plan der Frage
      beiEingabe: (w) => {
        feld = w[0];
        if (!orte.length) return;
        const t = w[0];
        const q = t !== null && t > 0 ? planBauen(eingabe(t)) : plan;
        if (q.fehler) return;
        if (q !== plan) getippt = q;
        vorschauSetzen(q);
      },
    };
    const a: Antwort = await k.frage(frage);

    if (a.art === "punkt") {
      // Treffer auf einem Netzkörper (Klick bzw. „@x,y,z|<netz-id>“) – oder schon Löcher im Netz
      const aufNetz = a.punkt.objekt !== undefined ? k.zustand().szene.objekte.get(a.punkt.objekt) : undefined;
      let r: Awaited<ReturnType<typeof ortAusPunkt>>;
      if (aufNetz?.art === "netz" || netzZiel) {
        const nz: NetzObjekt = aufNetz?.art === "netz" ? aufNetz : netzZiel!;
        if ((netzZiel && nz.id !== netzZiel.id) || (!netzZiel && orte.length)) {
          k.ablehnen(tr`Eine Bohrung geht in einen Körper (${ziel ? `„${ziel.name}“` : tr("den ersten")}) – erst mit Enter übernehmen`);
          continue;
        }
        const o = netzOrt(nz, a.punkt.p, (plan.masse?.schaft.d ?? 3) / 2);
        r = "grund" in o ? o : { ziel: nz as unknown as Koerper, ort: o };
      } else r = await ortAusPunkt(k, cache, a.punkt, ziel?.id);
      if ("grund" in r) {
        k.ablehnen(r.grund);
        continue;
      }
      // Getippte Tiefe gilt ab diesem Klick (leeres Feld: es bleibt bei `tiefe`)
      const t: number | null = typeof feld === "number" && Number.isFinite(feld) && feld > 0 && feld !== tiefe ? feld : null;
      const passt = (orteT: BohrOrt[], z: Koerper | null, dz: KoerperDaten | null, tt: number | null) => {
        const q = planBauen({ ...eingabe(tt), ziel: z, daten: dz, orte: orteT });
        return q.masse ? q.fehler : null; // ohne Maße (nicht in der Normtabelle) sagt es die Info schon
      };
      // Klick auf ein gesetztes Loch (innerhalb des Schaftradius): wieder weg – die getippte Tiefe gilt dann, wenn
      // sie für die übrigen passt. Ein Skript gibt Punkte als Lochorte an, nicht zum Umschalten: dort ablehnen,
      // sonst fehlte still ein Loch („ein Loch zu wenig und keiner merkt es“); weg nimmt „zurueck“.
      const rs = (plan.masse?.schaft.d ?? 2) / 2;
      const nah = orte.findIndex((o) => abstand(o.welt.ursprung, r.ort.welt.ursprung) < rs);
      if (nah >= 0 && k.quelle === "fern") {
        k.ablehnen(tr`An dieser Stelle sitzt schon Loch ${nah + 1} (näher als ${zahl(rs)} mm) – „zurueck“ entfernt das letzte`);
        continue;
      }
      if (nah >= 0) {
        orte = orte.filter((_, i) => i !== nah);
        if (!orte.length) [ziel, daten, netzZiel] = [null, null, null];
        if (t !== null && !einsatzZuKurz(plan.masse, t) && !passt(orte, ziel, daten, t)) [tiefe, feld] = [t, undefined];
        continue;
      }
      const netz: NetzObjekt | null = (r.ziel as unknown as SzObjekt).art === "netz" ? (r.ziel as unknown as NetzObjekt) : null;
      const d = netz ? netzKoerperDaten(netz) : await cache.holen(r.ziel.handle);
      // Passt das Loch hier? Eine neu getippte Tiefe muss auch für die schon gesetzten passen.
      const fehler = passt([r.ort], r.ziel, d, t ?? tiefe) ?? (t !== null && orte.length ? passt([...orte, r.ort], r.ziel, d, t) : null);
      if (fehler) {
        k.ablehnen(fehler);
        continue;
      }
      [ziel, daten, orte] = [r.ziel, d, [...orte, r.ort]];
      netzZiel = netz;
      if (t !== null) [tiefe, feld] = [t, undefined];
      continue;
    }

    if (a.art === "wahl") {
      if (a.gruppe === undefined) {
        if (a.wert === "zurueck" && orte.length) {
          orte = orte.slice(0, -1);
          if (!orte.length) [ziel, daten, netzZiel] = [null, null, null];
        } else k.ablehnen(a.wert === "zurueck" ? tr("Es ist noch kein Loch gesetzt") : tr`Option „${a.wert}“ gibt es hier nicht`);
        continue;
      }
      const g = gruppen.find((x) => x.id === a.gruppe);
      const o: WahlOption | undefined = g?.optionen.find((x) => x.wert === a.wert);
      if (!g || !o) {
        k.ablehnen(tr`„${a.wert}“ gibt es ${g ? `in „${g.name}“` : tr`als Gruppe „${a.gruppe}“`} nicht`);
        continue;
      }
      if (o.gesperrt) {
        k.ablehnen(tr`${g.name} „${o.name}“ geht gerade nicht: ${o.hinweis ?? tr("nicht wählbar")}`);
        continue;
      }
      wahlAnwenden(vorgaben, g.id, o.wert);
      if (g.id === "ende") tiefe = o.wert === "tiefe" ? (tiefe ?? tiefeVorschlag(plan.masse, vorgaben)) : null;
      if (g.id === "kreise") kreiseBehalten = o.wert === "behalten";
      continue;
    }

    if (a.art === "feld") {
      // Zugaben im Panel (Abschnitt „Zugaben“) und der Schalter „Zugaben aus (Normmaß)“
      const grund = zugabeSetzen(vorgaben, a.feld, a.wert);
      if (grund) k.ablehnen(grund);
      continue;
    }

    let bereit: Plan | null = null; // bei getippter Tiefe schon geprüft
    if (a.art === "werte") {
      // Eine abgelehnte Tiefe ändert nichts (die Frage gilt weiter, ein Skript sieht den alten Zustand)
      const t = a.werte[0];
      if (!(Number.isFinite(t) && t > 0)) {
        k.ablehnen(tr("Die Tiefe muss größer als 0 sein"));
        continue;
      }
      const kurz = einsatzZuKurz(plan.masse, t);
      if (kurz) {
        k.ablehnen(kurz);
        continue;
      }
      if (orte.length) {
        const g = getippt as Plan | null;
        bereit = g && g.tiefe === t && gleicheEingabe(g, eingabe(t)) ? g : planBauen(eingabe(t));
        if (bereit.fehler) {
          k.ablehnen(bereit.fehler);
          continue;
        }
      }
      [tiefe, feld] = [t, undefined];
      if (!orte.length) continue; // nur die Tiefe gesetzt – jetzt Stellen anklicken
    } else if (a.art !== "fertig") {
      k.ablehnen(tr("Diese Eingabe passt hier nicht"));
      continue;
    }

    // Übernehmen (Enter oder getippte Tiefe mit gesetzten Löchern)
    if (!orte.length || !ziel) {
      k.ablehnen(tr("Noch keine Stelle gewählt – ebene Fläche anklicken"));
      continue;
    }
    const p = bereit ?? plan;
    if (p.fehler) {
      k.ablehnen(p.fehler);
      continue;
    }
    if (netzZiel) {
      // ein Netz-Boolean, das Ergebnis bleibt ein Netzkörper
      let neuNetz: NetzObjekt;
      try {
        neuNetz = await netzBohren(k, wb, netzZiel, p.loecher.map((l, i) => ({ segmente: l.aufbau.segmente, sys: p.orte[i].sys })));
      } catch (f) {
        if (istAbbruch(f, k)) throw f;
        k.ablehnen(tr`Bohren ging nicht: ${fehlerText(f)} – ⌫ entfernt das letzte Loch`);
        continue;
      }
      const z = k.zustand();
      uebernehmenMitHinweisen(k, verlaufsName(p.wirksam, p.orte.length), { szene: mitObjekt(z.szene, neuNetz), auswahl: { objekte: [neuNetz.id], teile: [] } }, []);
      if (k.quelle === "nutzer") bohrungMerken(vorgaben);
      return;
    }
    let e: KoerperErgebnis;
    try {
      await v.untaetig();
      e = v.passtZu(p) ? v.uebernehmen()! : await planRechnen(k, wb, p);
    } catch (f) {
      if (istAbbruch(f, k)) throw f;
      k.ablehnen(tr`Bohren ging nicht: ${fehlerText(f)} – ⌫ entfernt das letzte Loch`);
      continue;
    }
    const z = k.zustand();
    const alt = z.szene.objekte.get(ziel.id);
    if (alt?.art !== "koerper") throw new Error(tr("Der Zielkörper ist nicht mehr da"));
    // Direktbearbeitung: flach – Erzeuger, Merkmale und basis fallen weg (sonst verschluckte ein
    // Nachrechnen aus basis die Löcher); lokal gebohrt, die Platzierung bleibt; Farben und Maße folgen der Historie
    const flach = geometrieErsetzen(z.szene, alt.id, { handle: e.koerper, historien: [e.historie] });
    let szene = flach.szene;
    const fertigObjekt = szene.objekte.get(alt.id);
    if (fertigObjekt?.art === "koerper") {
      const fi = await k.kern.anfrage("info", { handle: e.koerper }, { signal: k.signal });
      const vorherTags = new Set(daten!.info.flaechen.map((f) => f.tag));
      const neuTags = new Set(e.historie.erzeugtAus.map(([tag]) => tag));
      const nummer = Math.max(0, ...(alt.rollen ?? []).map((r) => Number(/^bohrung-(\d+)\./.exec(r.name)?.[1] ?? 0)));
      const rollen = [...(fertigObjekt.rollen ?? [])];
      p.orte.forEach((ort, i) => {
        const neuFlaechen = fi.flaechen.filter((f) => neuTags.has(f.tag) || !vorherTags.has(f.tag));
        const kandidat = neuFlaechen.filter((f) => f.typ === "zylinder" || f.typ === "kegel");
        const tags = kandidat.filter((f) => {
          const d = minus(f.mitte, ort.sys.ursprung); const axial = skalar(d,ort.sys.achse);
          return Math.hypot(...minus(d,mal(ort.sys.achse,axial))) < 0.01;
        });
        if (p.tiefe !== null) {
          const grund = neuFlaechen.filter((f) => f.typ === "eben" && f.ebene && Math.abs(skalar(f.ebene.normale,ort.sys.achse)) > 0.999 && Math.abs(skalar(minus(f.mitte,ort.sys.ursprung),ort.sys.achse)-p.tiefe!*ort.sys.massstab) < 0.01).map((f) => f.tag);
          if (grund.length) rollen.push({name:`bohrung-${nummer+i+1}.grund`,tags:grund}); // sprache: fest
        }
        if (p.wirksam.typ === "einschmelz") {
          const einsatz = tags.filter((f) => f.typ === "zylinder" && (f.achse?.radius ?? 0) > (p.masse?.schaft.d ?? 0)*ort.sys.massstab/2+0.01).map((f) => f.tag);
          if (einsatz.length) rollen.push({name:`bohrung-${nummer+i+1}.einsatz`,tags:einsatz}); // sprache: fest
        }
        for (const typ of ["zylinder","kegel"] as const) {
          const t = tags.filter((f) => f.typ === typ).map((f) => f.tag);
          if (t.length) rollen.push({name:`bohrung-${nummer+i+1}.${typ === "kegel" ? "senkung" : "wand"}`,tags:t});
        }
      });
      szene = mitObjekt(szene, { ...fertigObjekt, rollen });
    }
    k.daten?.({ bohrungen: p.orte.map(() => ({ groesse: p.wirksam.groesse, durchmesser: p.masse?.schaft.d, ...(p.wirksam.typ === "senkkopf" && p.masse?.kopf && {senkung:{d:p.masse.kopf.d,winkel:90}}), tiefe: p.tiefe ?? "durch" })) });
    const kreisIds = kreiseBehalten ? [] : p.orte.flatMap((o) => o.kreise ?? []);
    if (kreisIds.length) szene = entfernenMitElementen(szene, kreisIds);
    uebernehmenMitHinweisen(k, verlaufsName(p.wirksam, p.orte.length), { szene, auswahl: { objekte: [ziel.id], teile: [] } }, flach.hinweise);
    if (k.quelle === "nutzer") bohrungMerken(vorgaben); // ohne Tiefe: die steht nicht in den Vorgaben
    return;
  }
}

// Felder des Abschnitts „Zugaben“ (gemerkt mit den übrigen Vorgaben)
function zugabeFelder(v: Readonly<BohrungVorgaben>): Feld[] {
  return [
    ...ZUGABE_NAMEN.map((n) => zugabeFeld(n, v.zugabe[n])),
    { id: "zugabenAus", name: tr("Zugaben aus (Normmaß)"), art: "schalter", an: v.zugabenAus, ort: "seite", abschnitt: ABSCHNITT_ZUGABEN },
  ];
}
// Ein Zugabe-Feld setzen; Grund bei ungültigem Wert
function zugabeSetzen(v: BohrungVorgaben, feld: string, wert: unknown): string | null {
  if (feld === "zugabenAus") {
    if (typeof wert !== "boolean") return tr("Zugaben aus: an oder aus");
    v.zugabenAus = wert;
    return null;
  }
  const name = ZUGABE_NAMEN.find((n) => ZUGABE_FELD[n].id === feld);
  if (!name) return tr`Feld „${feld}“ gibt es hier nicht`;
  const x = typeof wert === "number" ? wert : Number(String(wert).replace(",", "."));
  const min = name === "opferschicht" ? 0 : -1;
  if (!Number.isFinite(x) || x < min || x > 2) return `${ZUGABE_FELD[name].name}: ${zahl(min)} … 2 mm`;
  v.zugabe = { ...v.zugabe, [name]: x };
  return null;
}

// Gruppenwahl in die Vorgaben schreiben (ende/kreise/tiefe regelt der Befehl daneben)
function wahlAnwenden(v: BohrungVorgaben, gruppe: string, wert: string) {
  switch (gruppe) {
    case "groesse":
      v.groesse = wert as Groesse;
      break;
    case "typ": {
      v.typ = wert as LochTyp;
      // Gibt es die Größe für den neuen Typ nicht, auf die nächste vorhandene springen
      if (!verfuegbar(v.groesse, v.typ, normOptionen(v))) {
        const i = GROESSEN.indexOf(v.groesse);
        const naechste = [...GROESSEN].sort((a, b) => Math.abs(GROESSEN.indexOf(a) - i) - Math.abs(GROESSEN.indexOf(b) - i)).find((g) => verfuegbar(g, v.typ, normOptionen(v)));
        if (naechste) v.groesse = naechste;
      }
      break;
    }
    case "passung":
      v.passung = wert as BohrungVorgaben["passung"];
      break;
    case "gewindeArt":
      v.gewindeArt = wert as BohrungVorgaben["gewindeArt"];
      break;
    case "ende":
      if (wert === "wand" || wert === "alles") v.ende = wert;
      break;
    case "seite":
      v.seite = wert as BohrungVorgaben["seite"];
      break;
    case "mutter":
      v.mutter = wert === "mit";
      break;
    case "mutterform":
      v.mutterFlach = wert === "flach";
      break;
    case "tropfen":
      v.tropfen = wert as BohrungVorgaben["tropfen"];
      break;
    case "opferschicht":
      v.opferschicht = wert === "auto";
      break;
  }
}

let angemeldet = false;
export function bohrungAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen("koerper.bohrung", bohrung);
}
