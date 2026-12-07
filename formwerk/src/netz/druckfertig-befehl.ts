// Rüstung druckfertig (Etappe 5, Befehl „netz.druckfertig“): ein Netzteil – meist ein importiertes Rüstungsteil aus
// einem STL oder FBX – in einem Zug druckfertig machen: Zustand prüfen → auf Wunsch eingeschlossene Innenteile
// entfernen → zur Schale mit fester Wandstärke verdicken (offene Flächen beidseitig, geschlossene nach innen oder
// außen) → die Wand nachmessen und Stellen unter der Mindestwand zählen.
// Leiste: Wandstärke (mm), Richtung (r: nach innen · nach außen, wirkt nur bei geschlossenen Teilen). Rechts: Rechenweite
// (0 = automatisch), Mindestwand, Schalter „Innenteile entfernen“. Enter rechnet: genau EIN Verlaufsschritt
// „<Name> druckfertig machen“ – das Teil bleibt unter gleicher Id, Namen und Lage, nur sein Netz wird die dichte Schale;
// Rückgängig bringt das alte Netz zurück (wie bei „Netz reparieren“).
// Die Rechnung läuft im Netz-Worker (dienst.ts): die Oberfläche bleibt frei, die Meldungszeile zeigt den Fortschritt,
// Esc beendet den Worker. Rechenweite automatisch: so fein wie möglich, aber höchstens einige Millionen Gitterpunkte.
// Mehrere Teile (Auswahl oder „ganze Gruppe“ aus dem Zerleger): EINE Frage nach Wand, Richtung, Rechenweite, Mindestwand und
// Innenteilen, dann rechnet der Befehl die Stücke nacheinander (je Stück eine Anfrage an den Netz-Dienst, nie mehrere
// gleichzeitig im Speicher). Jedes fertige Stück ersetzt den einen Verlaufsschritt des Laufs („N Teile druckfertig machen“):
// Esc lässt die fertigen Stücke stehen, Rückgängig holt alle zurück. Ein Stück, das scheitert, hält die Reihe nicht an.

import { type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import { hautVon } from "./haut.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { gruppenMitglieder, mitObjekt, type Szene, type SzObjekt } from "../szene/szene.ts";
import { netzImWeltmass } from "../umwandeln/ablauf.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { netzDienst } from "./dienst.ts";
import { aufloesungWaehlen, DICKE_MAX, DICKE_MIN, type DruckfertigBericht, MINDEST_MAX, MINDEST_MIN } from "./druckfertig.ts";
import { HAUT_WEG_TEXT, netzBerichtVon } from "./objekte.ts";
import { NetzFehler, type NetzDaten } from "./typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const DRUCKFERTIG_BEFEHL = "netz.druckfertig";
type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;

export const DRUCKFERTIG_START = { dicke: 2, mindest: STARTWERTE.grenze.wand } as const;
interface Werte {
  dicke: number;
  richtung: "innen" | "aussen";
  aufloesung: number; // 0 = automatisch
  mindest: number;
  innen: boolean;
}
const VORGABE: Werte = { dicke: DRUCKFERTIG_START.dicke, richtung: "innen", aufloesung: 0, mindest: DRUCKFERTIG_START.mindest, innen: false };
const zahl = (x: number, n = 2) => x.toLocaleString(gebiet(), { maximumFractionDigits: n });
const FORTSCHRITT_MS = 250;
const prozent = (x: number) => `${Math.round(100 * x).toLocaleString(gebiet())} %`;

function werteAus(x: Record<string, unknown>): Werte {
  const w = { ...VORGABE };
  const z = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
  w.dicke = z(x.dicke, DICKE_MIN, DICKE_MAX) ?? w.dicke;
  w.mindest = z(x.mindest, MINDEST_MIN, MINDEST_MAX) ?? w.mindest;
  w.aufloesung = z(x.aufloesung, 0, DICKE_MAX) ?? w.aufloesung;
  if (w.aufloesung > w.dicke / 2) w.aufloesung = 0;
  if (x.richtung === "innen" || x.richtung === "aussen") w.richtung = x.richtung;
  if (typeof x.innen === "boolean") w.innen = x.innen;
  return w;
}

// Ab diesem Flächenanteil unter der Mindestwand ist es eine Warnung; einzelne Grate und Kanten sind keine.
export const WARN_ANTEIL = 0.01;
// Ab diesem Flächenanteil der Vorlage unter der Mindestwand schlägt der Dialog „nach außen“ vor (nach innen bliebe sie zu dünn).
export const VORWAHL_ANTEIL = 0.05;
// Über so vielen Dreiecken (je Stück) wird die Vorlage nicht vorab gemessen. Die Messung läuft im Netz-Worker (Anfrage
// „vorlage“, Esc bricht sofort ab), der Dialog wartet aber auf sie: gemessen (Stichprobe 50 000 Dreiecke, Suchstruktur über
// alle) etwa 1,3 s bei 160 000 und 3,8 s bei 490 000 Dreiecken – darüber wartete man zu lange. Die Messung selbst
// (verdicken.ts mindestwand) nimmt höchstens eine Million.
export const VORWAHL_DREIECKE_MAX = 500_000;
// Mehrere Stücke: jedes geschlossene Stück entscheidet für sich (dünnes nach außen, dickes nach innen). Gemessen wird aber
// nur eine Stichprobe: die größten Stücke, höchstens VORWAHL_MESS_MAX, nur solche mit mindestens VORWAHL_KLEIN der längsten
// Seite des größten (im Weltmaß), und nur innerhalb von VORWAHL_ZEIT_MS (das erste wird immer gemessen). Danach kommen die
// kleinen Stücke dran, die billig zu messen sind (höchstens VORWAHL_BILLIG_DREIECKE Dreiecke, die einfachsten zuerst, höchstens
// VORWAHL_MESS_MAX_KLEIN) – gerade kleine, dünne Stücke sollen nicht blind dem Nachbarn folgen. Alle übrigen Stücke folgen dem
// nächsten gemessenen Nachbarn (Abstand der Mitten) – so rechnen auch 500 Stücke nicht minutenlang vor; die Meldung sagt,
// wie viele nur dem Nachbarn folgten.
export const VORWAHL_MESS_MAX = 24;
export const VORWAHL_MESS_MAX_KLEIN = 24;
export const VORWAHL_BILLIG_DREIECKE = 5000;
export const VORWAHL_ZEIT_MS = 3000;
export const VORWAHL_KLEIN = 0.1;
/** Flächenanteil (0…1) als Prozentwert für den Text: unter 0,1 „weniger als 0,1“, unter 1 zwei Stellen (nie „1 %“ für einen
 *  Wert, der noch keine Warnung auslöst: gedeckelt auf 0,99), bis 10 eine Stelle, darüber ganze Prozent. */
export function anteilProzent(x: number): string {
  const p = 100 * x;
  if (p > 0 && p < 0.1) return tr("weniger als 0,1 %");
  if (p < 1) return `${Math.min(0.99, Math.round(p * 100) / 100).toLocaleString(gebiet(), { maximumFractionDigits: 2 })} %`;
  return `${p.toLocaleString(gebiet(), { maximumFractionDigits: p < 10 ? 1 : 0 })} %`;
}
/** Lage in der Welt: die Messstelle (Maß des Teils mal Platzierung, Spalten zuerst) in mm, „12,3 | 4 | 5,6“. */
function lageText(stelle: readonly number[], m: ArrayLike<number>): string {
  const [x, y, z] = stelle;
  return [0, 1, 2].map((r) => zahl(m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r], 1)).join(" | ");
}
const IDENTITAET = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Unterkante in der Welt (Z nach der Platzierung)
function unterkante(n: NetzDaten, m: ArrayLike<number>): number {
  const p = n.positionen;
  let lo = Infinity;
  for (let i = 0; i < p.length; i += 3) lo = Math.min(lo, m[2] * p[i] + m[6] * p[i + 1] + m[10] * p[i + 2] + m[14]);
  return lo;
}
/**
 * Lag das Teil auf dem Bett (Unterkante Z = 0, z. B. ein Stück aus dem Zerleger in Drucklage), bleibt es dort: eine
 * offene Fläche wird nach beiden Seiten verdickt und ragte sonst um die halbe Wand unter das Bett, ein geschlossenes
 * Teil schwebte nach dem Rechnen manchmal knapp darüber. Sonst bleibt die
 * Platzierung, wie sie ist (ein Teil an der Figur soll nicht wandern).
 */
export function aufsBettHalten(alt: NetzDaten, neu: NetzDaten, m: Matrix4): Matrix4 {
  const vorher = unterkante(alt, m);
  if (!(Math.abs(vorher) <= 0.01)) return m;
  const nachher = unterkante(neu, m);
  // in beide Richtungen: verdickt nach unten ragte es unters Bett, ein geschlossenes Teil kann nach dem Rechnen auch
  // knapp darüber schweben (Rechenweite) – es soll wieder aufliegen
  if (!Number.isFinite(nachher) || Math.abs(nachher - vorher) <= 1e-6) return m;
  const r = [...m];
  r[14] += vorher - nachher;
  return r;
}

/**
 * Die Meldung nach dem Rechnen in Alltagssprache; `warnung`: nennenswert viel Fläche (ab 1 %) unter der Mindestwand.
 * `platzierung`: die Platzierung des Teils im Weltmaß (netzImWeltmass), damit die dünnste Stelle in Welt-mm steht.
 * Alte Berichte ohne die neuen Wandwerte bekommen die Meldung wie früher (jede Stelle unter der Mindestwand warnt).
 */
export function druckfertigText(name: string, b: DruckfertigBericht, platzierung: ArrayLike<number> = IDENTITAET): { text: string; warnung: boolean } {
  const stellen = b.stellenUnterMindest;
  const anteil = typeof b.anteilUnterMindest === "number" ? b.anteilUnterMindest : null; // null: alter Bericht
  const lage = b.duennsteStelle && b.duennsteStelle.every(Number.isFinite) ? tr` (bei ${lageText(b.duennsteStelle, platzierung)} mm)` : "";
  const mindest = tr`Mindestwand von ${zahl(b.mindest)} mm`;
  const vorlage = typeof b.vorlageUnterMindest === "number" && b.vorlageUnterMindest > 0 ? b.vorlageUnterMindest : 0;
  const teile = [
    tr`„${name}“ ist jetzt ${zahl(b.dicke)} mm dick und druckfertig${b.geschlossen ? "" : tr(" – die offene Fläche ist zu einem dichten Teil geworden")}`,
    b.bereinigt > 0 && tr`${b.bereinigt.toLocaleString(gebiet())} ${b.bereinigt === 1 ? tr("Dreieck") : tr("Dreiecke")} beim Säubern entfallen (doppelt oder ohne Fläche)`,
    !!b.aufgetrennt && tr`${b.aufgetrennt.toLocaleString(gebiet())} ${b.aufgetrennt === 1 ? tr("Kante") : tr("Kanten")} mit mehr als zwei Flächen vorher aufgetrennt (Teile, die sich an einer Kante berührten, sind jetzt getrennt)`,
    b.innenteile > 0 && tr`${b.innenteile.toLocaleString(gebiet())} ${b.innenteile === 1 ? tr("Innenteil") : tr("Innenteile")} entfernt`,
    b.ueberschneidungen && tr`Original: ${b.ueberschneidungen.toLocaleString(gebiet())} Stellen, an denen sich Flächen durchdringen`,
    b.duennste !== null ? tr`dünnste Wand ${zahl(b.duennste)} mm${lage}` : tr("keine Gegenwand gemessen"),
    typeof b.wandPerzentil1 === "number" && tr`1 % der Fläche dünner als ${zahl(b.wandPerzentil1)} mm`,
    stellen > 0
      ? anteil !== null
        ? tr`${stellen.toLocaleString(gebiet())} ${stellen === 1 ? tr("Stelle") : tr("Stellen")} unter der ${mindest} (${anteilProzent(anteil)} der Fläche)`
        : tr`${stellen.toLocaleString(gebiet())} ${stellen === 1 ? tr("Stelle") : tr("Stellen")} unter der ${mindest}`
      : tr`keine Stelle unter der ${mindest} gefunden`,
    vorlage > 0 && tr`${anteilProzent(vorlage)} der Vorlage ist schon dünner als ${zahl(b.mindest)} mm – nach innen verdicken macht das nicht dicker; nach außen verdicken`,
    b.ungueltigeStellen > 0 && tr`an ${b.ungueltigeStellen.toLocaleString(gebiet())} ${b.ungueltigeStellen === 1 ? tr("Stelle") : tr("Stellen")} ließ sich die Wand nicht messen (nicht mitgezählt)`,
    !!b.doppelflaechen && tr`${b.doppelflaechen.toLocaleString(gebiet())} ${b.doppelflaechen === 1 ? tr("doppelt liegende Fläche") : tr("doppelt liegende Flächen")} ohne Dicke beidseitig verdickt`,
    !!b.ueberlappung && b.ueberlappung >= 1 && tr`dicker Teil und verdickte Flächen überlappen sich um ${zahl(b.ueberlappung / 1000, 1)} cm³ – der Slicer legt sie zusammen`,
    // Verdeckte Stellen (sich durchdringende Teile): die Wand eines Teils für sich – zusammen kann es dicker sein
    !!b.verdeckteUnterMindest && typeof b.verdeckteDuennste === "number" &&
      tr`wo sich Teile durchdringen, ist ein Teil für sich an ${b.verdeckteUnterMindest.toLocaleString(gebiet())} ${b.verdeckteUnterMindest === 1 ? tr("Stelle") : tr("Stellen")} nur ${zahl(b.verdeckteDuennste)} mm dick (zusammen evtl. dicker)`,
    tr`gerechnet mit ${zahl(b.aufloesung, 3)} mm Rechenweite`,
    tr("Rückgängig bringt das alte Teil zurück"),
  ].filter(Boolean);
  return { text: teile.join(" · "), warnung: anteil !== null ? anteil >= WARN_ANTEIL : stellen > 0 };
}

// ── Mehrere Teile auf einmal ───────────────────────────────────────────────────────────────────────────────────
/** Richtung, in der ein Stück gerechnet wurde: „offen“ = offene Fläche (wird beidseitig dick), sonst nach innen oder außen. */
export interface StueckRichtung {
  name: string;
  richtung: "innen" | "aussen" | "offen";
  grund: "gewaehlt" | "gemessen" | "nachbar" | "vorgabe";
  anteil?: number; // nur bei „gemessen“: Anteil der Vorlage unter der Mindestwand (0…1)
}
export interface AlleStueck {
  name: string;
  bericht: DruckfertigBericht;
  richtung?: StueckRichtung;
}
export interface AlleErgebnis {
  gesamt: number; // so viele Stücke standen in der Reihe
  fertig: readonly AlleStueck[];
  gescheitert: readonly { name: string; grund: string }[];
  offen: readonly string[]; // nach Abbruch: Namen der Stücke, die nicht mehr drankamen
  abgebrochen: boolean;
  hautWeg: boolean;
  sekunden: number;
  geteilt?: boolean; // ein fremder Schritt kam dazwischen: die Stücke stehen in mehr als einem Verlaufsschritt
}
const LISTE_MAX = 3; // so viele Namen stehen in der Meldung, der Rest wird gezählt
const kurz = (t: string, n = 110) => {
  const e = t.replace(/\s+/g, " ").trim();
  return e.length > n ? `${e.slice(0, n - 1)}…` : e;
};
function namenListe(namen: readonly string[]): string {
  const k = namen.slice(0, LISTE_MAX).map((n) => `„${n}“`).join(", ");
  return namen.length > LISTE_MAX ? tr`${k} und ${(namen.length - LISTE_MAX).toLocaleString(gebiet())} weitere` : k;
}
export function dauerText(s: number): string {
  if (s < 10) return `${zahl(s, 1)} s`;
  if (s < 60) return `${Math.round(s)} s`;
  return tr`${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/** Die Abschlussmeldung für mehrere Stücke in Alltagssprache; `warnung`: etwas fehlt, ist zu dünn oder hat das Skelett verloren. */
export function alleText(e: AlleErgebnis, mindest: number, dicke: number): { text: string; warnung: boolean } {
  const n = e.fertig.length;
  const stuecke = (x: number) => `${x.toLocaleString(gebiet())} ${x === 1 ? tr("Stück") : tr("Stücken")}`; // nach „von“ und „in“: Dativ
  let duennste: { wert: number; name: string } | null = null, stellen = 0, stellenStuecke = 0, innen = 0, bereinigt = 0, ungueltig = 0, alt = false;
  let schlecht: { anteil: number; name: string } | null = null, vorlageStuecke = 0, vorlageMax = 0, vorlageName = "";
  for (const s of e.fertig) {
    const b = s.bericht;
    if (b.duennste !== null && (duennste === null || b.duennste < duennste.wert)) duennste = { wert: b.duennste, name: s.name };
    const anteil = typeof b.anteilUnterMindest === "number" ? b.anteilUnterMindest : null; // null: alter Bericht
    if (b.stellenUnterMindest > 0) (stellen += b.stellenUnterMindest, stellenStuecke++);
    if (anteil === null) alt = alt || b.stellenUnterMindest > 0;
    else if (b.stellenUnterMindest > 0 && (schlecht === null || anteil > schlecht.anteil)) schlecht = { anteil, name: s.name };
    if (typeof b.vorlageUnterMindest === "number" && b.vorlageUnterMindest > 0) {
      vorlageStuecke++;
      if (b.vorlageUnterMindest > vorlageMax) (vorlageMax = b.vorlageUnterMindest, vorlageName = s.name);
    }
    ungueltig += b.ungueltigeStellen ?? 0;
    innen += b.innenteile;
    bereinigt += b.bereinigt;
  }
  // Warnung erst ab nennenswerter Fläche beim schlechtesten Stück; alte Berichte (ohne Flächenanteil) warnen bei jeder Stelle
  const duenn = alt || (schlecht !== null && schlecht.anteil >= WARN_ANTEIL);
  const teile: (string | false)[] = [
    e.abgebrochen
      ? tr`Abgebrochen: ${n.toLocaleString(gebiet())} von ${stuecke(e.gesamt)} sind druckfertig mit ${zahl(dicke)} mm Wand${e.offen.length ? tr` – es fehlen ${namenListe(e.offen)}` : ""}`
      : tr`${n.toLocaleString(gebiet())} von ${stuecke(e.gesamt)} druckfertig mit ${zahl(dicke)} mm Wand`,
    e.gescheitert.length > 0 && tr`nicht geklappt: ${e.gescheitert.slice(0, LISTE_MAX).map((g) => `„${g.name}“ (${kurz(g.grund)})`).join(", ")}${e.gescheitert.length > LISTE_MAX ? tr` und ${(e.gescheitert.length - LISTE_MAX).toLocaleString(gebiet())} weitere` : ""}`,
    n > 0 && (duennste ? tr`dünnste Wand ${zahl(duennste.wert)} mm („${duennste.name}“)` : tr("keine Gegenwand gemessen")),
    n > 0 && (stellen > 0
      ? tr`${stellen.toLocaleString(gebiet())} ${stellen === 1 ? tr("Stelle") : tr("Stellen")} unter der Mindestwand von ${zahl(mindest)} mm in ${stuecke(stellenStuecke)}${schlecht ? tr`, am meisten in „${schlecht.name}“ (${anteilProzent(schlecht.anteil)} der Fläche)` : ""}`
      : tr`keine Stelle unter der Mindestwand von ${zahl(mindest)} mm gefunden`),
    vorlageStuecke > 0 && tr`bei ${stuecke(vorlageStuecke)} ist die Vorlage schon dünner als ${zahl(mindest)} mm, am meisten „${vorlageName}“ (${anteilProzent(vorlageMax)}) – nach innen verdicken macht das nicht dicker; nach außen verdicken`,
    ungueltig > 0 && tr`an ${ungueltig.toLocaleString(gebiet())} ${ungueltig === 1 ? tr("Stelle") : tr("Stellen")} ließ sich die Wand nicht messen (nicht mitgezählt)`,
    innen > 0 && tr`${innen.toLocaleString(gebiet())} ${innen === 1 ? tr("Innenteil") : tr("Innenteile")} entfernt`,
    bereinigt > 0 && tr`${bereinigt.toLocaleString(gebiet())} ${bereinigt === 1 ? tr("Dreieck") : tr("Dreiecke")} beim Säubern entfallen`,
    tr`Rechenzeit ${dauerText(e.sekunden)}`,
    n > 0 && (e.geteilt ? tr("dazwischen kam ein anderer Schritt – Rückgängig nimmt die Stücke in mehreren Schritten zurück") : tr("Rückgängig bringt alle Stücke zurück")),
  ];
  const text = teile.filter(Boolean).join(" · ") + (e.hautWeg ? `. ${HAUT_WEG_TEXT}` : "");
  return { text, warnung: e.abgebrochen || e.gescheitert.length > 0 || duenn || e.hautWeg };
}

const weltProbe = (o: NetzObjekt) => netzImWeltmass({ netz: { positionen: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indizes: new Uint32Array([0, 1, 2]) }, platzierung: o.platzierung, name: o.name });
// Nur der Maßstab ins Weltmaß (oder die Meldung, warum es keins gibt) – das Netz selbst skaliert, wer es braucht
function weltMassstab(o: NetzObjekt): number | string {
  const probe = weltProbe(o);
  return typeof probe === "string" ? probe : probe.massstab;
}

export async function druckfertigBefehl(k: Kontext) {
  let werte = k.quelle === "nutzer" || k.vorgaben === "zuletzt" ? werteAus(vorgabenLesen(DRUCKFERTIG_BEFEHL)) : { ...VORGABE };
  const z0 = k.zustand();
  // Gewählte Teile (mehrere: alle nacheinander); `umfang` „gruppe“ nimmt dazu alle Teile ihrer Gruppen (z. B. vom Zerleger)
  let ids: string[] = z0.auswahl.objekte.filter((x) => z0.szene.objekte.get(x)?.art === "netz");
  let umfang: "auswahl" | "gruppe" = "auswahl";
  const ziele = (): string[] => {
    const szene = k.zustand().szene;
    const rein = new Set<string>();
    for (const i of ids) {
      const o = szene.objekte.get(i);
      if (o?.art !== "netz") continue;
      rein.add(i);
      if (umfang === "gruppe" && o.gruppe !== undefined) for (const m of gruppenMitglieder(szene, o.gruppe)) if (szene.objekte.get(m)?.art === "netz") rein.add(m);
    }
    return [...rein];
  };

  // Vorwahl der Richtung: ist die Vorlage schon dünner als die Mindestwand, höhlt „nach innen“ sie nur aus (macht sie nicht
  // dicker) – der Dialog schlägt dann „nach außen“ vor. Nie gegen eine ausdrückliche Wahl: was der Nutzer oder der Aufrufer
  // (Antwort „richtung=…“, bei Fern mit „zuletzt“-Vorgaben auch die gemerkte Richtung) gesetzt hat, bleibt.
  let richtungGesetzt = k.quelle !== "nutzer" && k.vorgaben === "zuletzt";
  interface Entscheid { aussen: boolean; anteil: number | null; woher: "gemessen" | "nachbar" }
  interface Vorwahl {
    anteil: number; stueck: string; // die dünnste Vorlage unter den Stücken, die nach außen gehen, und ihr Name
    sekunden: number; vorher: Werte["richtung"];
    entscheid: Map<string, Entscheid>; // je geschlossenem Stück (Id)
    aussen: number; gemessen: number;
  }
  let vorwahl: Vorwahl | null = null;
  const messCache = new Map<string, { netz: NetzDaten; mindest: number; anteil: number | null }>(); // Messung je Stück, solange Netz und Mindestwand gleich sind
  let gemessenFuer = "";
  let rechenweiteHinweis = ""; // die Wand wurde dünner als zweimal die gesetzte Rechenweite: sie steht wieder auf automatisch

  // Fortschritt in der Meldungszeile; am Ende (fertig, Fehler, Esc) verschwindet sie wieder, falls noch unsere
  let fortschrittMeldung: { text: string; art: "info"; fluechtig: true } | null = null, zuletzt = 0, schritt = "";
  const esc = k.quelle === "nutzer" ? tr(" – Esc bricht ab") : "";
  const fortschritt = (kopf: string) => (anteil: number, text: string) => {
    const jetzt = Date.now();
    if (text === schritt && anteil < 1 && jetzt - zuletzt < FORTSCHRITT_MS) return;
    zuletzt = jetzt;
    schritt = text;
    meldung.value = fortschrittMeldung = { text: `${kopf}: ${text} … ${prozent(anteil)}${esc}`, art: "info", fluechtig: true };
  };
  const fortschrittWeg = () => {
    if (fortschrittMeldung && meldung.peek() === fortschrittMeldung) meldung.value = null;
    fortschrittMeldung = null;
  };
  k.amEnde(fortschrittWeg);

  await vorlageVorwahl();
  for (;;) {
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "punkt": {
        const o = a.punkt.objekt ? k.zustand().szene.objekte.get(a.punkt.objekt) : undefined;
        if (o?.art !== "netz") {
          k.ablehnen(o?.art === "koerper" ? tr`„${o.name}“ ist schon ein fester Körper – hier geht es um STL-Teile` : tr("Daneben – ein STL-Teil anklicken"));
          continue;
        }
        ids = [o.id];
        await vorlageVorwahl();
        continue;
      }
      case "wahl":
        if (a.gruppe === "richtung" && (a.wert === "innen" || a.wert === "aussen")) {
          werte = { ...werte, richtung: a.wert };
          richtungGesetzt = true;
        } else if (a.gruppe === "umfang" && (a.wert === "auswahl" || a.wert === "gruppe")) {
          umfang = a.wert;
          await vorlageVorwahl();
        } else k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "werte": {
        const t = a.werte[0];
        if (t === undefined || Number.isNaN(t)) continue;
        const g = feldSetzen("dicke", t);
        if (g) k.ablehnen(g);
        continue;
      }
      case "feld": {
        const g = feldSetzen(a.feld, a.wert);
        if (g) k.ablehnen(g);
        else if (a.feld === "mindest") await vorlageVorwahl(); // neue Mindestwand: neu messen, Vorwahl und Hinweis passend nachziehen
        continue;
      }
      case "fertig":
        if (await (ziele().length > 1 ? fertigAlle(ziele()) : fertig())) return;
        continue;
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }

  // Misst – einmal je Auswahl, nicht je Stück neu – die Vorlage der geschlossenen Stücke (Stichprobe, siehe VORWAHL_MESS_MAX)
  // und entscheidet je Stück: ein nennenswerter Teil schon dünner als die Mindestwand → „außen“, sonst „innen“. Stücke ohne
  // eigene Messung (klein, über dem Zeitbudget, zu viele Dreiecke) folgen dem nächsten gemessenen Nachbarn. Je Messung
  // Stichprobe ≤ 50 000 Dreiecke (vorlageMessen), gerechnet im Netz-Worker mit Fortschritt; Stücke über VORWAHL_DREIECKE_MAX
  // werden nicht selbst gemessen. Ein Fehler lässt die Richtung, wie sie ist; Esc bricht die Messung sofort ab.
  async function vorlageVorwahl(): Promise<void> {
    const alle = ziele();
    const schluessel = `${alle.join("|")}@${werte.mindest}`; // die Messung gilt für diese Stücke UND diese Mindestwand
    if (schluessel === gemessenFuer) return;
    gemessenFuer = schluessel;
    if (vorwahl && !richtungGesetzt) werte = { ...werte, richtung: vorwahl.vorher }; // das alte Stück ist nicht mehr gewählt
    vorwahl = null;
    if (richtungGesetzt || werte.richtung !== "innen") return;
    const szene = k.zustand().szene;
    const kand: { o: NetzObjekt; g: number; mitte: number[]; messbar: boolean; dreiecke: number }[] = [];
    for (const i of alle) {
      const o = szene.objekte.get(i);
      if (o?.art !== "netz" || o.gesperrt || netzBerichtVon(i, szene)?.geschlossen === false) continue; // offene Teile werden beidseitig dick
      const h = huelle(o.netz, o.platzierung);
      const dreiecke = o.netz.indizes.length / 3;
      kand.push({ o, g: h.laenge, mitte: h.mitte, messbar: dreiecke <= VORWAHL_DREIECKE_MAX, dreiecke });
    }
    // Reihenfolge der Auswahl spielt keine Rolle: groß zuerst, bei Gleichstand nach Name und Id
    kand.sort((x, y) => y.g - x.g || (x.o.name < y.o.name ? -1 : x.o.name > y.o.name ? 1 : x.o.id < y.o.id ? -1 : 1));
    const messbare = kand.filter((c) => c.messbar);
    if (messbare.length === 0 || k.signal.aborted) return;
    const gross = messbare.filter((c) => c.g >= messbare[0].g * VORWAHL_KLEIN).slice(0, VORWAHL_MESS_MAX);
    const dabei = new Set(gross);
    const billig = messbare.filter((c) => !dabei.has(c) && c.dreiecke <= VORWAHL_BILLIG_DREIECKE)
      .sort((x, y) => x.dreiecke - y.dreiecke || y.g - x.g || (x.o.id < y.o.id ? -1 : 1)).slice(0, VORWAHL_MESS_MAX_KLEIN);
    const ziel = [...gross, ...billig];
    const t0 = performance.now();
    const gemessen = new Map<string, number>(); // Id → Anteil der Vorlage unter der Mindestwand
    for (const [n, c] of ziel.entries()) {
      if (n > 0 && performance.now() - t0 > VORWAHL_ZEIT_MS) break;
      if (k.signal.aborted) return;
      const alt = messCache.get(c.o.id);
      if (alt && alt.netz === c.o.netz && alt.mindest === werte.mindest) {
        if (alt.anteil !== null) gemessen.set(c.o.id, alt.anteil);
        continue;
      }
      const massstab = weltMassstab(c.o);
      if (typeof massstab === "string") continue;
      let anteil: number | null;
      try {
        // das Weltmaß bringt der Worker selbst herbei (massstab): auch das neu Verschweißen läuft nicht hier
        const kopf = ziel.length > 1 ? tr`Druckfertig „${c.o.name}“ (${n + 1} von ${ziel.length})` : tr`Druckfertig „${c.o.name}“`;
        ({ anteil } = await netzDienst().anfrage("vorlage", { netz: c.o.netz, mindest: werte.mindest, massstab }, { signal: k.signal, fortschritt: fortschritt(kopf) }));
      } catch {
        if (k.signal.aborted) return;
        continue; // ein Absturz der Messung: dieses Stück folgt dem Nachbarn, die Richtung bleibt sonst, wie sie ist
      } finally {
        fortschrittWeg();
      }
      messCache.set(c.o.id, { netz: c.o.netz, mindest: werte.mindest, anteil });
      if (anteil !== null) gemessen.set(c.o.id, anteil);
    }
    const sekunden = (performance.now() - t0) / 1000;
    if (k.signal.aborted || gemessenFuer !== schluessel || richtungGesetzt || gemessen.size === 0) return;
    const entscheid = new Map<string, Entscheid>();
    const mess = kand.filter((c) => gemessen.has(c.o.id));
    for (const c of kand) {
      const eigen = gemessen.get(c.o.id);
      if (eigen !== undefined) {
        entscheid.set(c.o.id, { aussen: eigen >= VORWAHL_ANTEIL, anteil: eigen, woher: "gemessen" });
        continue;
      }
      let best = mess[0], bestAbstand = Infinity;
      for (const m of mess) {
        const d = (m.mitte[0] - c.mitte[0]) ** 2 + (m.mitte[1] - c.mitte[1]) ** 2 + (m.mitte[2] - c.mitte[2]) ** 2;
        if (d < bestAbstand) [best, bestAbstand] = [m, d];
      }
      entscheid.set(c.o.id, { aussen: entscheid.get(best.o.id)?.aussen ?? (gemessen.get(best.o.id)! >= VORWAHL_ANTEIL), anteil: null, woher: "nachbar" });
    }
    let aussen = 0, anteil = -1, stueck = "";
    for (const c of kand) {
      const e = entscheid.get(c.o.id)!;
      if (!e.aussen) continue;
      aussen++;
      if (e.anteil !== null && e.anteil > anteil) [anteil, stueck] = [e.anteil, c.o.name];
    }
    if (aussen === 0) return;
    vorwahl = { anteil, stueck, sekunden, vorher: werte.richtung, entscheid, aussen, gemessen: gemessen.size };
    if (aussen === entscheid.size) werte = { ...werte, richtung: "aussen" }; // alle gehen nach außen: auch die Leiste zeigt es
  }

  // Die Richtung, in der dieses Stück gerechnet wird: eine ausdrückliche Wahl gilt für alle, sonst entscheidet die Vorwahl je Stück
  function richtungVon(id: string): Werte["richtung"] {
    const e = !richtungGesetzt ? vorwahl?.entscheid.get(id) : undefined;
    return e ? (e.aussen ? "aussen" : "innen") : werte.richtung;
  }
  function richtungBericht(name: string, id: string, geschlossen: boolean): StueckRichtung {
    if (!geschlossen) return { name, richtung: "offen", grund: richtungGesetzt ? "gewaehlt" : "vorgabe" };
    const e = !richtungGesetzt ? vorwahl?.entscheid.get(id) : undefined;
    return { name, richtung: richtungVon(id), grund: richtungGesetzt ? "gewaehlt" : e ? e.woher : "vorgabe", ...(e?.anteil != null && { anteil: e.anteil }) };
  }

  // Gemerkt wird nur, was der Nutzer gewählt hat – eine automatische Vorwahl „außen“ nicht (sonst gäbe es an der nächsten, dicken Platte keine Vorgabe „innen“ mehr)
  function richtungMerken(): Werte["richtung"] {
    return vorwahl && !richtungGesetzt ? vorwahl.vorher : werte.richtung;
  }

  // Länge der längsten Seite der Hülle und Mitte der Hülle in der Welt: die acht Ecken der lokalen Hülle mit der Platzierung
  // (Spaltenmatrix, 16 Zahlen) umgerechnet – so zählt auch eine skalierte oder gedrehte Platzierung mit
  function huelle(n: NetzDaten, m: ArrayLike<number>): { laenge: number; mitte: number[] } {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n.positionen.length; i += 3) for (let a = 0; a < 3; a++) {
      const v = n.positionen[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
    if (!Number.isFinite(min[0])) return { laenge: 0, mitte: [m[12], m[13], m[14]] };
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let e = 0; e < 8; e++) {
      const x = e & 1 ? max[0] : min[0], y = e & 2 ? max[1] : min[1], z = e & 4 ? max[2] : min[2];
      for (let r = 0; r < 3; r++) {
        const w = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
        if (w < lo[r]) lo[r] = w;
        if (w > hi[r]) hi[r] = w;
      }
    }
    return { laenge: Math.max(...hi.map((v, a) => v - lo[a])), mitte: [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2) };
  }

  function vorwahlText(w: Vorwahl, nurEins: boolean): string {
    const dauer = `${w.sekunden < 0.01 ? tr("unter 0,01") : zahl(w.sekunden, w.sekunden < 1 ? 2 : 1)} s`;
    const zeit = tr`gemessen in ${dauer}`;
    if (nurEins || w.entscheid.size === 1) {
      const folge = werte.richtung === "aussen" ? tr("darum nach außen") : tr("so wie gewählt, nach innen");
      return tr`${anteilProzent(w.anteil)} der Vorlage ist dünner als ${zahl(werte.mindest)} mm – nach innen bliebe sie zu dünn, ${folge} (${zeit})`;
    }
    const g = w.entscheid.size;
    const rest = g - w.gemessen;
    const wer = w.aussen === g ? tr`Alle ${g.toLocaleString(gebiet())} geschlossenen Stücke gehen` : tr`${w.aussen.toLocaleString(gebiet())} von ${g.toLocaleString(gebiet())} geschlossenen Stücken gehen`;
    const uebrige = w.aussen === g ? "" : tr` – die übrigen ${(g - w.aussen).toLocaleString(gebiet())} nach innen`;
    return tr`${wer} nach außen, weil ihre Vorlage dünner als ${zahl(werte.mindest)} mm ist (am meisten „${w.stueck}“, ${anteilProzent(w.anteil)})${uebrige}; ${w.gemessen.toLocaleString(gebiet())} gemessen${rest > 0 ? tr`, ${rest.toLocaleString(gebiet())} wie der nächste Nachbar` : ""} (in ${dauer})`;
  }
  // Nachsatz der Ergebnismeldung: sagt auch dem Fernaufrufer, dass die Richtung vorgewählt war (und dass die Rechenweite
  // wegen einer dünneren Wand auf automatisch zurückgesetzt wurde). `gerechnet`: die Richtungen der Stücke dieses Laufs
  function vorwahlNachsatz(gerechnet?: readonly StueckRichtung[]): string {
    let richtung = "";
    if (vorwahl && !richtungGesetzt && gerechnet) {
      const zu = gerechnet.filter((r) => r.richtung !== "offen");
      const aussen = zu.filter((r) => r.richtung === "aussen").length;
      if (aussen > 0) richtung = tr`. Richtung nach außen bei ${aussen.toLocaleString(gebiet())} von ${zu.length.toLocaleString(gebiet())} geschlossenen Stücken, weil ihre Vorlage dünner als ${zahl(werte.mindest)} mm war – die übrigen ${(zu.length - aussen).toLocaleString(gebiet())} nach innen (je Stück im Ergebnis unter „richtungen“)`;
    } else if (vorwahl && werte.richtung === "aussen") richtung = tr`. Richtung nach außen: ${anteilProzent(vorwahl.anteil)} der Vorlage war dünner als ${zahl(werte.mindest)} mm`;
    return richtung + (rechenweiteHinweis && werte.aufloesung === 0 ? `. ${rechenweiteHinweis}` : "");
  }

  function feldSetzen(feld: string, wert: unknown): string | null {
    if (feld === "dicke" && typeof wert === "number") {
      if (!(wert >= DICKE_MIN && wert <= DICKE_MAX)) return tr`Wandstärke ${zahl(wert, 3)} mm geht nicht (${zahl(DICKE_MIN)} … ${zahl(DICKE_MAX)} mm)`;
      // Eine gesetzte Rechenweite über der halben neuen Wand ginge nicht mehr: zurück auf automatisch, und das sagen
      // (sonst lehnte erst Enter ab, mit einem Grund, der zur Wand nicht passt)
      if (werte.aufloesung > wert / 2) {
        rechenweiteHinweis = tr`Rechenweite ${zahl(werte.aufloesung, 3)} mm steht jetzt auf automatisch – sie darf höchstens die halbe Wandstärke sein (${zahl(wert / 2, 3)} mm)`;
        meldung.value = { text: rechenweiteHinweis, art: "info" };
        werte = { ...werte, dicke: wert, aufloesung: 0 };
        return null;
      }
      werte = { ...werte, dicke: wert };
      return null;
    }
    if (feld === "mindest" && typeof wert === "number") {
      if (!(wert >= MINDEST_MIN && wert <= MINDEST_MAX)) return tr`Mindestwand ${zahl(wert, 3)} mm geht nicht (${zahl(MINDEST_MIN)} … ${zahl(MINDEST_MAX)} mm)`;
      werte = { ...werte, mindest: wert };
      return null;
    }
    if (feld === "aufloesung" && typeof wert === "number") {
      if (!(wert === 0 || (wert > 0 && wert <= werte.dicke / 2))) return tr`Rechenweite ${zahl(wert, 3)} mm geht nicht: höchstens die halbe Wandstärke (${zahl(werte.dicke / 2, 3)} mm), 0 = automatisch`;
      werte = { ...werte, aufloesung: wert };
      rechenweiteHinweis = "";
      return null;
    }
    if (feld === "innen" && typeof wert === "boolean") {
      werte = { ...werte, innen: wert };
      return null;
    }
    return tr`Feld „${feld}“ passt hier nicht`;
  }

  function frage(): Omit<Anforderung, "beantworten"> {
    const alle = ziele();
    const id = alle[0];
    const o = id ? (k.zustand().szene.objekte.get(id) as NetzObjekt | undefined) : undefined;
    const szene = k.zustand().szene;
    const mehrere = alle.length > 1;
    const felder: Feld[] = [
      { id: "dicke", name: tr("Wandstärke"), einheit: "mm", wert: werte.dicke, min: DICKE_MIN, max: DICKE_MAX, schritt: 0.1, startwert: DRUCKFERTIG_START.dicke },
      { id: "aufloesung", name: tr("Rechenweite"), einheit: "mm", wert: werte.aufloesung, min: 0, max: DICKE_MAX, schritt: 0.05, ort: "seite", abschnitt: tr("Genauigkeit"), platzhalter: tr("automatisch") },
      { id: "mindest", name: tr("Mindestwand"), einheit: "mm", wert: werte.mindest, min: MINDEST_MIN, max: MINDEST_MAX, schritt: 0.05, startwert: DRUCKFERTIG_START.mindest, ort: "seite", abschnitt: tr("Prüfung") },
      { id: "innen", name: tr("Innenteile entfernen"), art: "schalter", an: werte.innen, ort: "seite", abschnitt: tr("Aufräumen") },
    ];
    const gruppen: WahlGruppe[] = [
      {
        id: "richtung", name: tr("Richtung"), taste: "r",
        optionen: [
          { wert: "innen", name: tr("nach innen"), hinweis: tr("Bei geschlossenen Teilen wächst die Wand nach innen – das Außenmaß bleibt. Offene Flächen werden zu beiden Seiten dick."), ...(werte.richtung === "innen" && { an: true }) },
          { wert: "aussen", name: tr("nach außen"), hinweis: tr("Bei geschlossenen Teilen wächst die Wand nach außen – das Teil wird größer. Offene Flächen werden zu beiden Seiten dick."), ...(werte.richtung === "aussen" && { an: true }) },
        ],
      },
    ];
    // Hängt ein gewähltes Teil in einer Gruppe, kann der Lauf die ganze Gruppe nehmen (Ergebnis des Zerlegers)
    if (ids.some((i) => szene.objekte.get(i)?.gruppe !== undefined))
      gruppen.push({
        id: "umfang", name: tr("Umfang"),
        optionen: [
          { wert: "auswahl", name: tr("gewählte Teile"), hinweis: tr("Nur die gewählten STL-Teile werden druckfertig gemacht."), ...(umfang === "auswahl" && { an: true }) },
          { wert: "gruppe", name: tr("ganze Gruppe"), hinweis: tr("Alle STL-Teile der Gruppe der gewählten Teile – z. B. alle Stücke nach dem Zerlegen."), ...(umfang === "gruppe" && { an: true }) },
        ],
      });
    let hinweis: string;
    if (!o) hinweis = tr("STL-Teil anklicken (oder vorher wählen) – Enter macht es druckfertig");
    else if (mehrere) hinweis = tr`${alle.length.toLocaleString(gebiet())} STL-Teile mit ${zahl(werte.dicke)} mm Wand druckfertig machen – Enter rechnet sie nacheinander (das kann dauern)`;
    else if (o.gesperrt) hinweis = tr`„${o.name}“ ist gesperrt – entsperren oder ein anderes STL-Teil anklicken`;
    else hinweis = tr`„${o.name}“ mit ${zahl(werte.dicke)} mm Wand druckfertig machen – Enter rechnet (das kann etwas dauern)`;
    const frei = alle.some((i) => !szene.objekte.get(i)?.gesperrt);
    return { hinweis, punkt: true, felder, fertigErlaubt: !!o && frei, gruppen, info: mehrere ? infoMehrere(alle) : info(o) };
  }

  function infoMehrere(alle: readonly string[]): InfoZeile[] {
    const szene = k.zustand().szene;
    const gesperrt = alle.filter((i) => szene.objekte.get(i)?.gesperrt).length;
    const z: InfoZeile[] = [{ name: tr("Teile"), wert: tr`${alle.length.toLocaleString(gebiet())} STL-Teile${gesperrt ? tr`, davon ${gesperrt.toLocaleString(gebiet())} gesperrt (werden übersprungen)` : ""}` }];
    if (werte.aufloesung === 0) z.push({ name: tr("Rechenweite"), wert: tr("automatisch je Teil – zu große Teile werden übersprungen und genannt") });
    if (vorwahl) z.push({ name: tr("Richtung"), wert: vorwahlText(vorwahl, false) });
    return z;
  }

  function info(o: NetzObjekt | undefined): InfoZeile[] {
    const z: InfoZeile[] = [];
    if (!o) return z;
    if (vorwahl) z.push({ name: tr("Richtung"), wert: vorwahlText(vorwahl, true) });
    const b = netzBerichtVon(o.id, k.zustand().szene);
    // Nur der Maßstab: das Netz selbst skaliert der Worker (sonst verschweißte hier der Hauptthread das ganze Netz)
    const massstab = weltMassstab(o);
    if (typeof massstab === "string") {
      z.push({ name: tr("Fehler"), wert: massstab });
      return z;
    }
    if (b) {
      z.push({ name: tr("Zustand"), wert: b.geschlossen ? tr("dicht (geschlossen)") : tr`offen – ${b.offeneKanten.toLocaleString(gebiet())} offene Kanten, wird als Fläche verdickt` });
      const ausdehnung = b.max.map((v, a) => (v - b.min[a]) * massstab);
      z.push({ name: tr("Maße"), wert: `${ausdehnung.map((e) => zahl(e, 1)).join(" × ")} mm` });
      if (werte.aufloesung === 0) {
        const h = aufloesungWaehlen(ausdehnung, werte.dicke);
        z.push({ name: tr("Rechenweite"), wert: h === null ? tr`Teil zu groß für ${zahl(werte.dicke)} mm Wand in einem Zug – dickere Wand wählen oder erst zerlegen` : tr`automatisch ${zahl(h, 3)} mm` });
      }
    }
    return z;
  }

  async function fertig(): Promise<boolean> {
    const zs = k.zustand();
    const id = ziele()[0];
    const o = id ? zs.szene.objekte.get(id) : undefined;
    if (o?.art !== "netz") return (k.ablehnen(tr("Erst ein STL-Teil wählen")), false);
    if (o.gesperrt) return (k.ablehnen(tr`„${o.name}“ ist gesperrt – erst entsperren`), false);
    // Ins Weltmaß bringt der Worker das Netz selbst (massstab): kein Verschweißen im Hauptthread und keine Weltmaß-Kopie,
    // die der Verlauf mit dem alten Netz am Leben hielte
    const welt = weltProbe(o);
    if (typeof welt === "string") return (k.ablehnen(welt.replace(/ – so lässt sich.*$/, tr(" – die Wandstärke ließe sich nicht überall gleich halten"))), false);
    meldung.value = fortschrittMeldung = { text: tr`Druckfertig „${o.name}“ …`, art: "info", fluechtig: true };
    let r: { netz: NetzDaten; bericht: DruckfertigBericht };
    const richtung = richtungVon(o.id);
    try {
      r = await netzDienst().anfrage("druckfertig", { netz: o.netz, massstab: welt.massstab, optionen: { innenEntfernen: werte.innen, dicke: werte.dicke, richtung, aufloesung: werte.aufloesung, mindest: werte.mindest } }, { signal: k.signal, fortschritt: fortschritt(tr`Druckfertig „${o.name}“`) });
    } catch (e) {
      fortschrittWeg();
      if (k.signal.aborted || (e instanceof NetzFehler && e.art === "abgebrochen")) throw e;
      const text = e instanceof Error ? e.message : String(e);
      meldung.value = { text: tr`Druckfertig: ${text} – nichts geändert`, art: "fehler" };
      k.ablehnen(text);
      return false;
    }
    fortschrittWeg();
    // Zurück ins Maß des Teils (eine skalierte Platzierung bleibt, wie sie ist)
    const netz = insMass(r.netz, welt.massstab);
    const jetzt = k.zustand();
    const alt = jetzt.szene.objekte.get(o.id);
    if (alt?.art !== "netz") return (k.ablehnen(tr("Das Teil gibt es nicht mehr")), false);
    // Haut (netz/haut.ts): Verdicken und Innenteile entfernen ändern die Topologie – das Ergebnis hat keine Haut
    k.uebernehmen(tr`${o.name} druckfertig machen`, { szene: mitObjekt(jetzt.szene, { ...alt, netz, platzierung: aufsBettHalten(alt.netz, netz, alt.platzierung) }), auswahl: jetzt.auswahl });
    if (k.quelle === "nutzer") vorgabenMerken(DRUCKFERTIG_BEFEHL, { dicke: werte.dicke, richtung: richtungMerken(), aufloesung: werte.aufloesung, mindest: werte.mindest, innen: werte.innen });
    const t = druckfertigText(o.name, r.bericht, welt.platzierung);
    const hautWeg = hautVon(alt.netz) ? `. ${HAUT_WEG_TEXT}` : "";
    k.daten?.({ richtungen: [richtungBericht(o.name, o.id, r.bericht.geschlossen)] });
    meldung.value = { text: t.text + hautWeg + vorwahlNachsatz(), art: t.warnung || hautWeg ? "warnung" : "info" };
    return true;
  }

  // Zurück ins Maß des Teils (eine skalierte Platzierung bleibt, wie sie ist); ohne Skalierung dasselbe Objekt, keine Kopie
  function insMass(n: NetzDaten, massstab: number): NetzDaten {
    if (massstab === 1) return n;
    const p = new Float32Array(n.positionen.length);
    for (let i = 0; i < p.length; i++) p[i] = n.positionen[i] / massstab;
    return { positionen: p, indizes: n.indizes };
  }

  // Mehrere Teile: nacheinander im Netz-Dienst, immer nur ein Stück im Speicher. Jedes fertige Stück ersetzt den einen
  // Verlaufsschritt dieses Laufs – Esc oder ein Absturz lassen also nie einen halben Schritt zurück.
  async function fertigAlle(reihe: readonly string[]): Promise<boolean> {
    const start = Date.now();
    const fertigeStuecke: AlleStueck[] = [];
    const gescheitert: { name: string; grund: string }[] = [];
    let hautWeg = false, abgebrochen = false, abbruchFehler: unknown;
    let geteilt = false; // kam ein fremder Schritt dazwischen, stehen die Stücke in mehr als einem Schritt
    let eigeneSzene: Szene | null = null; // die Szene nach unserem letzten Schritt: ändert sich sonst etwas, ist der Schritt nicht mehr unser
    const gesetzt: { id: string; netz: NetzDaten }[] = []; // je fertigem Stück das gesetzte Netz (fertigeStuecke gleich geordnet)
    let imSchritt = 0; // Stücke im aktuellen eigenen Verlaufsschritt (ein fremder Schritt dazwischen beginnt einen neuen)
    const namen = reihe.map((i) => (k.zustand().szene.objekte.get(i)?.name ?? "?"));
    let weiter = 0;
    for (; weiter < reihe.length; weiter++) {
      if (k.signal.aborted) {
        abgebrochen = true;
        break;
      }
      const zs = k.zustand();
      const o = zs.szene.objekte.get(reihe[weiter]);
      const name = o?.name ?? namen[weiter];
      if (o?.art !== "netz") {
        gescheitert.push({ name, grund: tr("das Teil gibt es nicht mehr") });
        continue;
      }
      if (o.gesperrt) {
        gescheitert.push({ name, grund: tr("gesperrt") });
        continue;
      }
      const kopf = tr`Druckfertig – Stück ${weiter + 1} von ${reihe.length} – ${name}`;
      schritt = "";
      meldung.value = fortschrittMeldung = { text: `${kopf} …${esc}`, art: "info", fluechtig: true };
      let r: { netz: NetzDaten; bericht: DruckfertigBericht };
      let massstab = 1;
      try {
        const welt = weltProbe(o); // das Weltmaß-Netz rechnet der Worker (massstab), es bleibt nirgends liegen
        if (typeof welt === "string") {
          gescheitert.push({ name, grund: welt.replace(/ – so lässt sich.*$/, "") });
          continue;
        }
        massstab = welt.massstab;
        r = await netzDienst().anfrage("druckfertig", { netz: o.netz, massstab, optionen: { innenEntfernen: werte.innen, dicke: werte.dicke, richtung: richtungVon(o.id), aufloesung: werte.aufloesung, mindest: werte.mindest } }, { signal: k.signal, fortschritt: fortschritt(kopf) });
      } catch (e) {
        if (k.signal.aborted || (e instanceof NetzFehler && e.art === "abgebrochen")) {
          abgebrochen = true;
          abbruchFehler = e;
          break;
        }
        gescheitert.push({ name, grund: e instanceof Error ? e.message : String(e) });
        continue;
      }
      const jetzt = k.zustand();
      const alt = jetzt.szene.objekte.get(o.id);
      if (alt?.art !== "netz") {
        gescheitert.push({ name, grund: tr("das Teil gibt es nicht mehr") });
        continue;
      }
      const netz = insMass(r.netz, massstab);
      try {
        // Haut (netz/haut.ts): wie beim Einzelstück – das Ergebnis hat keine
        // Ersetzen nur, solange der aktuelle Schritt noch unser eigener ist; kam zwischendurch etwas dazu (Fern-Client,
        // Nutzer), bekommt das Stück einen neuen Schritt und der fremde bleibt, wie er ist
        // Das erste Stück auch mit „ersetzen“: ohne eigenen Schritt legt der Rahmen einen neuen an, übernimmt aber sofort
        // (keine verzögerte Rezept-Frage) – sonst stimmte eigeneSzene für das zweite Stück nicht
        const eigener = eigeneSzene !== null && jetzt.szene === eigeneSzene;
        if (eigeneSzene !== null && !eigener) geteilt = true;
        // Der Name zählt nur die Stücke dieses Schritts: nach einem fremden Schritt beginnt die Zählung neu
        const anzahl = (eigeneSzene !== null && !eigener ? 0 : imSchritt) + 1;
        k.uebernehmen(tr`${anzahl.toLocaleString(gebiet())} ${anzahl === 1 ? tr("Teil") : tr("Teile")} druckfertig machen`, { szene: mitObjekt(jetzt.szene, { ...alt, netz, platzierung: aufsBettHalten(alt.netz, netz, alt.platzierung) }), auswahl: jetzt.auswahl }, { ersetzen: eigeneSzene === null || eigener });
        eigeneSzene = k.zustand().szene;
        imSchritt = anzahl;
      } catch (e) {
        if (!k.signal.aborted) throw e;
        abgebrochen = true;
        break;
      }
      fertigeStuecke.push({ name, bericht: r.bericht, richtung: richtungBericht(name, o.id, r.bericht.geschlossen) });
      gesetzt.push({ id: o.id, netz });
      if (hautVon(alt.netz)) hautWeg = true;
    }
    fortschrittWeg();
    // Rückgängig mitten im Lauf (Strg+Z bricht ab und nimmt sofort den obersten Schritt zurück – unseren) oder ein fremder
    // Rückgängig-Schritt: Gezählt wird nur, was noch steht – sonst meldete der Lauf Stücke als fertig, die längst
    // zurückgenommen sind, und Fern bekäme „fertig“ statt „abgebrochen“
    let zurueckgenommen = 0;
    const szeneJetzt = k.zustand().szene;
    if (eigeneSzene !== null && szeneJetzt !== eigeneSzene) {
      for (let i = fertigeStuecke.length - 1; i >= 0; i--) {
        const x = szeneJetzt.objekte.get(gesetzt[i].id);
        if (x?.art === "netz" && x.netz === gesetzt[i].netz) continue;
        fertigeStuecke.splice(i, 1);
        gesetzt.splice(i, 1);
        zurueckgenommen++;
      }
    }
    if (zurueckgenommen > 0 && fertigeStuecke.length === 0) {
      k.signal.throwIfAborted(); // Strg+Z: wie Esc vor dem ersten Stück – abgebrochen, nichts geändert
      if (abgebrochen) throw abbruchFehler;
      // Ohne Abbruch (ein anderer hat zurückgenommen): nichts mehr geändert, die Frage bleibt offen
      meldung.value = { text: tr("Druckfertig: die fertigen Stücke sind wieder zurückgenommen – nichts geändert"), art: "fehler" };
      k.ablehnen(tr("Die fertigen Stücke sind wieder zurückgenommen – noch einmal Enter rechnet sie neu"));
      return false;
    }
    if (zurueckgenommen > 0) geteilt = true; // was noch steht, liegt in älteren Schritten
    // Abbruch, bevor ein Stück fertig war: wie beim Einzelstück als Abbruch enden (Fern: „abgebrochen“), nicht als „fertig“ ohne Schritt
    if (abgebrochen && fertigeStuecke.length === 0) {
      k.signal.throwIfAborted();
      throw abbruchFehler;
    }
    const offen = abgebrochen ? reihe.slice(weiter).map((_, i) => namen[weiter + i]) : [];
    const ergebnis: AlleErgebnis = { gesamt: reihe.length, fertig: fertigeStuecke, gescheitert, offen, abgebrochen, hautWeg, sekunden: (Date.now() - start) / 1000, geteilt };
    const t = alleText(ergebnis, werte.mindest, werte.dicke);
    if (fertigeStuecke.length === 0 && !abgebrochen) {
      // Nichts geworden: kein Schritt, die Frage bleibt offen – Wand oder Rechenweite ändern und noch einmal
      meldung.value = { text: tr`Druckfertig: ${t.text} – nichts geändert`, art: "fehler" };
      k.ablehnen(tr`Kein Stück ist druckfertig geworden – ${gescheitert[0] ? kurz(gescheitert[0].grund) : tr("Auswahl prüfen")}`);
      return false;
    }
    if (fertigeStuecke.length > 0 && k.quelle === "nutzer") vorgabenMerken(DRUCKFERTIG_BEFEHL, { dicke: werte.dicke, richtung: richtungMerken(), aufloesung: werte.aufloesung, mindest: werte.mindest, innen: werte.innen });
    const gerechnet = fertigeStuecke.flatMap((f) => (f.richtung ? [f.richtung] : []));
    k.daten?.({ richtungen: gerechnet });
    meldung.value = { text: t.text + vorwahlNachsatz(gerechnet), art: t.warnung ? "warnung" : "info" };
    return true;
  }
}
