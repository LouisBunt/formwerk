// Bindung Szene ↔ Ansicht 2.0: zeichnet geänderte Objekte neu (per Identität, siehe szene.unterschied),
// tesselliert über den Kern (Cache je Handle), überträgt Auswahl/Hover, beantwortet Punkt-Anforderungen der
// Befehle mit Fang (fang.ts) und setzt Klicks in Auswahl um.
// Bedient die Fernsteuerung den Befehl, beantworten Klicks nichts und ändern die Auswahl nicht – Drehen, Schieben und
// Zoomen bleiben frei, damit der Nutzer zuschauen kann (keine Sperrschicht).
// Dazu: Auswahl-Modus, gesperrte Objekte und Verbünde (Gruppen) an die Ansicht, Farb-Tokens beim Binden und nach
// einem Themenwechsel (einstellungen.oberflaeche), die Größe in Weltlage für die Eigenschaften (useWeltGroesse).
//
// Außerdem:
// - Vorschau-Liste (mehrere Körper mit Matrix und Stil) und Liste der ausgeblendeten Originale.
// - Zeiger-Automat: die Ansicht fragt ab 4 px, die Bindung entscheidet – ferngesteuert
//   oder bei einer Punktfrage bleibt es ein Klick (Loslassen beantwortet sie), während eines anderen Befehls ein
//   Rechteck, am Griff bzw. am greifbaren Körper ein Zug (transform.ziehen, ziehen.ts), mit Umschalt/Strg ein Rechteck.
//   Das Ende beantwortet die Punktfrage – nach dem Tippen nicht (Enter oder Klick übernimmt). Endet der Zug-Befehl
//   (Esc, Fehler, anderer Befehl), wird der Rest des Drucks verschluckt.
// - Anzeige-Lagen: Ziehen bewegt nur Matrizen (vorschauBewegung relativ zur angezeigten Lage, wartende Übernahmen),
//   ein ungewählter gezogener Körper wirkt schon gewählt (vorschauAuswahl).
// - Netzkörper: Anzeige-Netz aus dem Netz-Worker (netzanzeige.ts, gemerkt je Netz), gezeichnet wie ein Körper
//   (ein Draw-Call, Hover/Auswahl/Umriss/Gizmo gleich), nur als Ganzes wählbar, ohne Fangpunkte. Neu gezeichnet wird
//   nur bei neuen Netzdaten, Verschieben setzt die Matrix.
//
// Fangen: Fangdaten je Objekt mit Namen und Kantenpolylinien (fang.ts), exakte Kanten aus der Kern-Info bei
// Bedarf (exaktAnfordern, je Handle zwischengespeichert), Verdeckung über die Ansicht (Ansicht2.verdeckt). `zeiger.fang`
// ist {art, text} samt Bildpunkt des Fangs (Symbol am Zeiger, App2.tsx), die Hilfslinien zeichnet die Ansicht
// gestrichelt; Merkpunkte verfallen am Befehlsende. Ein Körperzug greift an einem eigenen Fangpunkt (greifpunkt).
// Konstruktionsebenen: gezeichnet aus app/ebenen.ts (abgeleitete Lage, Rechteck, verwaist), sichtbar über
// Auge und Ansicht → Ebenen; im Körper-Modus wählbar, Doppelklick öffnet ihren Befehl. Fixierte Ebenen (ohne Bezug)
// zieht das Gizmo wie eine Kurve.
// Drehen/Skalieren: ein Zug am Drehring startet transform.drehen, am Würfel transform.skalieren (Druckstelle
// als Start, gemessen im Bild – bildPunkt), ein Klick ohne Zug deren Zahlenmodus; den Sektor zeichnet die Ansicht in der
// Achsfarbe (drehSektor). Loslassen, Rechtsklick und ein Loslassen vor der ersten Frage gelten für jeden dieser Züge.

import { batch, effect, signal, untracked } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import * as THREE from "three";
import { abbrechen, aktiv as aktiverBefehl, anforderung, type Antwort, antworten, type DoppelklickHook, getippt, type KontextHook, type LaufErgebnis, type Punkt, starten, type ZeigerMod } from "../../befehle/rahmen.ts";
import { befehl } from "../../befehle/register.ts";
import { testmodus } from "../../diagnose/testschnittstelle.ts";
import type { Handle, Info, Matrix4, Netz, Vec3 } from "../../kern2/protokoll.ts";
import { type Auswahl, auswahlErweitern, type Szene, type SzObjekt, type Teilauswahl, unterschied, verbundKarte } from "../../szene/szene.ts";
import { betroffeneKomponenten, instanzBlaetter, type InstanzObjekt } from "../../szene/komponenten.ts";
import { anwenden, EINS, invers, matMal, normaleAnwenden } from "../../werkzeuge/mathe.ts";
import { freiformAktualisieren, freiformAktiv, freiformBetreten, freiformMaske, freiformPinselVorschau, freiformVerlassen, freiformZugAbbruchSetzen, hindernisIdsFuerSitzung, maskeHolen } from "../../freiform/modus.ts";
import { type HindernisFeld, hindernisFeldAusNetzen } from "../../freiform/anschmiegen.ts";
import { SculptNetz, sculptNetzBearbeitbar, sculptNetzLesend } from "../../freiform/bvh-sculpt.ts";
import { gitterAuswerten, gitterBasisHolen, gitterVerformen } from "../../freiform/gitter.ts";
import { kaefigKlonen } from "../../freiform/kaefig.ts";
import { pinselTupfer, pinselZiehenBewegen, pinselZiehenStart, type ZiehenAnker } from "../../freiform/pinsel.ts";
import { kaefigZuSubdNetz } from "../../freiform/subd.ts";
import { STANDARD_SYMMETRIE, type KontrollKaefig, type PinselArt, type VerformungsGitter } from "../../freiform/typen.ts";
import { weicherZugAnwenden } from "../../freiform/verformen.ts";
import { einstellungen, thema } from "../../zustand/einstellungen.ts";
import { linealAn, linksImLeeren, mausPreset, orthoAn, rasterAn } from "./navigation.ts";
import {
  anzeigeMinZSetzen,
  ausstehendeLagen,
  bildPunktSetzen,
  blickRichtungSetzen,
  drehSektor,
  greifpunktFangenSetzen,
  hilfslinien,
  hilfslinienFarbig,
  kameraTakt,
  hilfspunkte,
  konstruktionsEbene,
  lineal,
  rasterSchritt,
  mausObjekt,
  mausPunkt,
  vorschauAuswahl,
  vorschauBewegung,
  vorschauErsetzt,
  vorschauErsetztListe,
  vorschauKoerper,
  vorschauListe,
  vorschauMatrix,
  vorschauPlatzierungen,
} from "../hilfen.ts";
import { regionen } from "../regionen.ts";
import { auswahlModus, beiSchritt, k, kernBereit, sucheOffen, uebernehmen, zustand } from "../zustand.ts";
import { netzBefehleAnmelden } from "../../netz/befehle.ts";
import { netzAnlegen, netzBerichtVon, netzBoolean, netzReparieren, netzSchneiden, type NetzObjekt } from "../../netz/objekte.ts";
import { pruefen as netzPruefen } from "../../netz/netz.ts";
import type { NetzDaten } from "../../netz/typen.ts";
import { meldung } from "../../befehle/rahmen.ts";
import { netzAnzeige } from "./netzanzeige.ts";
import type { Ansicht2, Hervorhebung, Treffer, ZugEntscheidung, ZugStart } from "./ansicht2.ts";
import { ebenenAnzeige } from "../ebenen.ts";
import { SKIZZE_ZIEHEN_ID, type SkizzeZiehenParameter, skizzenVorschau, trimmHervorhebung } from "../../skizze/befehle.ts";
import { exakteKanten, fangDaten } from "../../skizze/kurven.ts";
import { skizzenHover, skizzenWarnung } from "../../skizze/werkzeuge.ts";
import { skizzenStatus } from "../../skizze/modell.ts";
import { skizzeAktiv, skizzeBetreten, skizzenStand, skizzeVerlassen } from "../../skizze/modus.ts";
import { weltPolylinien } from "../../skizze/skizze.ts";
import { ebeneStarten } from "../../werkzeuge/ebenen.ts";
import { exaktAnfordernSetzen, fangErlaubt, fangExaktSetzen, fangHilfe, fangpunkteSetzen, fangpunkteVergessen, greifpunkt, merkpunkteLeeren, punktMitFang } from "./fang.ts";
import { anzeigeNetzQuelleSetzen, huelleMelden, infoFertig, infoVon, lokaleHuelleFertig, punktHuelle } from "../infos.ts";
import { type HuellNetz, konvexNetz, quaderNetz } from "../../werkzeuge/huellkoerper.ts";
import { type GriffArt, istRing } from "./gizmo.ts";
import { type DirektArt, istDirekt } from "./direktgriffe.ts";
import { VERSATZ_ID, type VersatzParameter, wandZiel } from "../../werkzeuge/pushpull.ts";
import { kantenZiel } from "../../werkzeuge/kantengriff.ts";
import { bewegteIds, griffAchse, griffEbene, ZIEHEN_ID, zugEbeneFuer, type ZugParameter } from "./ziehen.ts";
import { DREHEN_ID, type DrehParameter, SKALIEREN_ID, type SkalierParameter } from "../../werkzeuge/transform.ts";
import { zugRohwert } from "./zugmathe.ts";
import { schnitt, schnittBereich, schnittEbene, schnittMitBereich } from "./schnitt.ts";
import { tr } from "../../sprache/sprache.ts";

export { fangErlaubt, fangpunkteSetzen, punktMitFang }; // Bestand (tasten-test.ts, Fang-Filter)

// Für Maß-HUD, Fangsymbol und Statusleiste: wo ist die Maus, was wurde gefangen (Art, Tooltip, Bildpunkt des Fangs)
export interface ZeigerFang {
  art: string;
  text: string;
  x: number;
  y: number;
}
export const zeiger = signal<{ x: number; y: number; p: Vec3 | null; fang: ZeigerFang | null } | null>(null);
export const zeichnet = signal(0); // offene Tessellierungen
const freiformHoverGriff = signal<number | null>(null);

// Die Fernsteuerung bedient den laufenden Befehl: Maus beantwortet nichts (Kamera bleibt frei)
const ferngesteuert = () => aktiverBefehl.peek()?.quelle === "fern";

let aktiv: Ansicht2 | null = null;
export const aktiveAnsicht2 = () => aktiv;

// Haken für Kontextmenü und Doppelklick (Gruppen): die Ansicht meldet, die Pakete hängen sich an
let kontextHaken: KontextHook<Treffer> | null = null;
let doppelklickHaken: DoppelklickHook<Treffer> | null = null;
export const kontextHakenSetzen = (h: KontextHook<Treffer> | null) => void (kontextHaken = h);
export const doppelklickHakenSetzen = (h: DoppelklickHook<Treffer> | null) => void (doppelklickHaken = h);

const netze = new Map<string, Promise<Netz>>(); // "handle|qualitaet" → Netz
const fertigeNetze = new Map<string, Netz>(); // dieselben, sobald da (Vorschau-Liste ohne Warten je Mausbewegung)
// Hüllen aus den Anzeige-Netzen für die Breitphase der Kollisionsprüfung (app/infos.ts anzeigeHuelle): kein Kern-Aufruf;
// unbearbeitete Importe zeichnen nur die grobe Vorschau-Qualität (± ihre größere Sehne, die Hülle bleibt nie zu klein)
anzeigeNetzQuelleSetzen((h) => fertigeNetze.get(`${h}|anzeige`) ?? fertigeNetze.get(`${h}|vorschau`));
function tessellieren(h: Handle, q: "vorschau" | "anzeige" = "anzeige"): Promise<Netz> {
  const key = `${h}|${q}`;
  let p = netze.get(key);
  if (!p) {
    zeichnet.value++;
    p = k().anfrage("tessellieren", { handle: h, qualitaet: q }).finally(() => zeichnet.value--);
    p.then(
      (n) => {
        // 1.1: die Hülle des Netzes merken (Vorfilter ohne Kern, app/infos.ts) – bis auf die Sehnentoleranz genau
        const b = punktHuelle(n.positionen);
        if (b) huelleMelden(h, { ...b, toleranz: n.toleranz });
        if (netze.get(key) === p) fertigeNetze.set(key, n);
      },
      () => netze.delete(key),
    );
    netze.set(key, p);
    netzeKuerzen();
  }
  return p;
}
// Der Speicher hält höchstens NETZE_MAX Netze, die NICHT mehr gebraucht werden (Vorschauen, gelöschte oder geänderte
// Körper) – die ältesten fliegen zuerst. Netze von Handles, die in der Szene stehen, bleiben immer: sonst verdrängte
// sich der Speicher ab 401 verschiedenen Teilen selbst (große Baugruppe) – gleiche Teile bekämen eigene Netze statt
// gemeinsamer Puffer, und jedes Verschieben vernetzte alles neu im Kern. Mehr Speicher kostet das nicht, die Ansicht
// hält die gezeichneten Netze ohnehin. Ist alles geschützt, wird erst nach NETZE_LUFT weiteren Einträgen wieder gesucht.
const NETZE_MAX = 400, NETZE_LUFT = 32;
let netzeGeschuetzt = 0; // Größe nach dem letzten Kürzen, das nichts mehr fand
function netzeKuerzen(): void {
  if (netze.size <= NETZE_MAX || netze.size < netzeGeschuetzt + NETZE_LUFT) return;
  const inSzene = new Set<string>();
  for (const o of zustand.peek().szene.objekte.values()) if ("handle" in o) inSzene.add(String(o.handle));
  for (const key of netze.keys()) {
    if (netze.size <= NETZE_MAX) break;
    if (inSzene.has(key.slice(0, key.indexOf("|")))) continue;
    netze.delete(key);
    fertigeNetze.delete(key);
  }
  netzeGeschuetzt = netze.size > NETZE_MAX ? netze.size : 0;
}
export const netzSpeicherGroesse = () => netze.size; // für Tests
// Netz für die Vorschau-Liste: das angezeigte, wenn es das Handle schon gibt (Kopie-Vorschau), sonst „vorschau“
const listenSchluessel = (h: Handle) => (netze.has(`${h}|anzeige`) ? `${h}|anzeige` : `${h}|vorschau`);

// Detailstufe (1.1, Baugruppen): unbearbeitete Importe (Kaufteile, Bezug) gröber vernetzen – Sehnenfehler 2e-3 statt
// 5e-4 der Hüllen-Diagonale, rund ein Drittel der Dreiecke. Eigene und bearbeitete Teile bleiben „anzeige“.
export const anzeigeQualitaet = (o: SzObjekt): "vorschau" | "anzeige" => (o.art === "koerper" && o.herkunft && !o.herkunft.bearbeitet ? "vorschau" : "anzeige");

// Hüllkörper (1.1, ansicht.huellkoerper): Anzeige-Netz je Handle bzw. Netz und Art einmal gebaut – gleiche Teile teilen
// es (und damit die Puffer der Ansicht)
const huellNetze = new Map<string, Promise<HuellNetz>>();
const huellNetzeJeNetz = new WeakMap<NetzDaten, Map<string, Promise<HuellNetz>>>();
function huellNetzVon(o: Extract<SzObjekt, { art: "koerper" | "netz" }>, art: "quader" | "konvex"): Promise<HuellNetz> {
  if (o.art === "netz") {
    let m = huellNetzeJeNetz.get(o.netz);
    if (!m) huellNetzeJeNetz.set(o.netz, (m = new Map()));
    let p = m.get(art);
    if (!p) {
      const pos = o.netz.positionen;
      m.set(art, (p = Promise.resolve(art === "konvex" ? konvexNetz(pos) : quaderNetz(punktHuelle(pos) ?? { min: [0, 0, 0], max: [0, 0, 0] }))));
    }
    return p;
  }
  const h = o.handle;
  const schluessel = `${h}|${art}`;
  let p = huellNetze.get(schluessel);
  if (!p) {
    p = (async () => {
      if (art === "konvex") return konvexNetz((await tessellieren(h, "vorschau")).positionen);
      const b = lokaleHuelleFertig(h) ?? (await infoVon(h));
      return quaderNetz(b);
    })();
    p.catch(() => huellNetze.delete(schluessel));
    huellNetze.set(schluessel, p);
    if (huellNetze.size > 20_000) huellNetze.delete(huellNetze.keys().next().value!);
  }
  return p;
}

// Ein Zug läuft (die Bindung hat ihn gestartet): sein Befehl (Ziehen, am Ring Drehen, am Würfel Skalieren),
// sein Lauf und ein Loslassen, das vor seiner ersten Frage kam
let zugJetzt: { id: string; lauf: Promise<LaufErgebnis>; ende: { t: Treffer; mod: ZeigerMod } | null } | null = null;
// Strich (Trimmen per Ziehen): Ziehen mit gedrückter Maus in einer Frage mit `strich` sammelt die Zeigerpunkte;
// Loslassen beantwortet die Frage mit { art: "strich" }, Esc/Rechtsklick verwerfen nur den Strich
// Der Strich gehört zu seiner Frage (erkannt an `beantworten` – ein abgelehnter Klick ersetzt das Objekt, nicht die
// Frage): endet sie oder kommt eine andere, verfällt er samt dem Rest des Drucks.
let strichJetzt: { punkte: Punkt[]; frage: (a: Antwort) => void } | null = null;
const strichFrage = () => (strichJetzt && anforderung.peek()?.beantworten === strichJetzt.frage ? anforderung.peek() : null);
export function strichAbbrechen(): boolean {
  if (!strichJetzt) return false;
  strichFrage()?.strich?.([]);
  strichJetzt = null;
  aktiv?.zugBeenden(); // der Rest des Drucks wird verschluckt
  return true;
}

const darstellungVon = (o: SzObjekt) => (o.art === "koerper" || o.art === "netz" ? (o.darstellung ?? null) : null);

export function ansichtBinden2(a: Ansicht2): () => void {
  aktiv = a;
  let ebenenGezeigt = new Set<string>();
  const skizzenGezeigt = new Map<string, unknown[]>(); // Skizze → womit sie gezeigt ist (Modell, Ebene, Modus, Auswahl)
  let vorher: Szene = { objekte: new Map(), gruppen: [], komponenten: [], variablen: [] };
  let szeneFuerSperren: Szene | null = null;
  let einpassen: Szene | null = null;
  const einpassenWennBereit = () => {
    if (!einpassen || einpassen !== zustand.peek().szene) { einpassen = null; return; }
    for (const o of einpassen.objekte.values()) {
      if (!o.sichtbar || (o.art !== "koerper" && o.art !== "netz" && o.art !== "kurve")) continue;
      if (angezeigt.get(o.id) !== (o.art === "netz" ? o.netz : o.handle)) return;
    }
    einpassen = null;
    a.alles(); // inklusive neu abgelegter Kopien/Ausschnitte; Boden folgt im nächsten Bild dem Kameraziel
  };
  const angezeigt = new Map<string, Handle | NetzDaten>(); // Objekt → Handle bzw. Netz, mit dem es gerade gezeichnet ist
  blickRichtungSetzen(() => {
    const b = a.blickRichtung?.();
    return Array.isArray(b) ? b : null;
  });
  bildPunktSetzen((p) => a.projizieren(p)); // Drehen/Skalieren messen im Bild
  a.onRasterSchritt = (mm) => (rasterSchritt.value = mm);
  anzeigeMinZSetzen((ids, m) => a.minZ(ids, m)); // Drehen um X/Y: die Vorschau bleibt auf dem Boden

  // Anzeige-Lagen: wartende Übernahme (nur solange das alte Handle gezeichnet ist) bzw. Szenenstand als Basis, darauf
  // die relative Bewegung des Zugs; absolute Vorschau-Platzierungen gehen vor
  const anzeigeAktualisieren = () => {
    const s = zustand.peek().szene;
    const aus = ausstehendeLagen.peek(), bew = vorschauBewegung.peek(), abs = vorschauPlatzierungen.peek();
    const lagen = new Map<string, Matrix4>();
    const basis = (id: string): Matrix4 | undefined => {
      const w = aus.get(id);
      return w && angezeigt.get(id) === w.handle ? w.matrix : undefined;
    };
    for (const id of aus.keys()) {
      const b = basis(id);
      if (b) lagen.set(id, b);
    }
    if (bew) {
      for (const id of bew.ids) {
        const b = basis(id) ?? s.objekte.get(id)?.platzierung;
        if (b && angezeigt.has(id)) lagen.set(id, matMal(bew.matrix, b));
      }
      // Regionen (in Weltlage) gehen mit, wenn alle ihre Kurven gezogen werden
      const gezogen = new Set(bew.ids);
      for (const r of regionen.peek()) if (r.kurven.length && r.kurven.every((id) => gezogen.has(id))) lagen.set(r.id, bew.matrix);
    }
    if (abs) for (const [id, m] of abs) lagen.set(id, m);
    a.anzeigeLagenSetzen?.(lagen);
  };

  // Antwort auf eine Bewegungsfrage (Ziehen, G): der Punkt auf Zugebene bzw. Achse – ohne Messwert (Strahl parallel,
  // Blick entlang der Achse) gilt der zuletzt gezeigte Wert („fertig“), nie der Platzhalter des Treffers
  const bewegungBeantworten = (f: NonNullable<typeof anforderung.value>, t: Treffer) => {
    const p = punktMitFang(a, t, f);
    const gefangen = !!p.fang && p.fang !== "Raster"; // ein fremder Fangpunkt gilt auch ohne Messwert auf der Zugebene
    antworten(f.zugEbene && !p.roh && !gefangen ? { art: "fertig" } : { art: "punkt", punkt: p });
  };

  // Fangdaten eines gezeichneten Objekts (Name für den Tooltip); exakte Kanten holt fang.ts erst, wenn es sie braucht
  const fangAnmelden = (o: SzObjekt, n: Netz) => fangpunkteSetzen(o.id, n, o.platzierung, o.name, "handle" in o ? o.handle : undefined);
  exaktAnfordernSetzen((id) => {
    const o = zustand.peek().szene.objekte.get(id);
    if (!o || !("handle" in o) || !kernBereit.peek()) return;
    const m = o.platzierung;
    const h = o.handle;
    void infoVon(h).then(
      (i) => fangExaktSetzen(id, i.kanten, m, h),
      () => {},
    );
  });

  const zeichneNetz = async (o: NetzObjekt) => {
    if (!o.sichtbar) {
      fangpunkteVergessen(o.id);
      angezeigt.delete(o.id);
      return a.entfernen(o.id);
    }
    zeichnet.value++;
    let n: Awaited<ReturnType<typeof netzAnzeige>>;
    try {
      n = await netzAnzeige(o.netz);
    } catch (e) {
      meldung.value = { text: tr`Netz „${o.name}“ lässt sich nicht zeichnen: ${e instanceof Error ? e.message : e}`, art: "fehler" };
      return;
    } finally {
      zeichnet.value--;
    }
    const jetzt = zustand.peek().szene.objekte.get(o.id);
    // inzwischen überholt – auch von „Hüllkörper zeigen“ (dessen Quader ist meist vor dem Netz fertig)
    if (jetzt?.art !== "netz" || jetzt.netz !== o.netz || !jetzt.sichtbar || darstellungVon(jetzt) !== null) return;
    const erstes = a.koerperAnzahl() === 0;
    a.koerperSetzen(o.id, n.netz, jetzt.platzierung, { netzkoerper: true, kantenSegmente: n.kanten });
    a.platzierungSetzen(o.id, jetzt.platzierung);
    angezeigt.set(o.id, o.netz);
    fangpunkteSetzen(o.id, { fangpunkte: [] }, jetzt.platzierung, jetzt.name); // ohne Punkte (nur „Fläche“) – der Name für den Tooltip
    anzeigeAktualisieren();
    if (erstes) a.alles();
    einpassenWennBereit();
  };

  // Hüllkörper (1.1): Quader bzw. konvexe Hülle statt des Netzes, nur als Ganzes wählbar, ohne Fangpunkte
  const zeichneHuelle = async (o: Extract<SzObjekt, { art: "koerper" | "netz" }>, art: "quader" | "konvex") => {
    zeichnet.value++;
    let h: HuellNetz;
    try {
      h = await huellNetzVon(o, art);
    } catch (e) {
      meldung.value = { text: tr`„${o.name}“ lässt sich nicht als Hüllkörper zeigen: ${e instanceof Error ? e.message : e}`, art: "fehler" };
      return;
    } finally {
      zeichnet.value--;
    }
    const jetzt = zustand.peek().szene.objekte.get(o.id);
    const quelle = (x: SzObjekt | undefined) => (x?.art === "netz" ? x.netz : x && "handle" in x ? x.handle : undefined);
    if (!jetzt || jetzt.art !== o.art || quelle(jetzt) !== quelle(o) || !jetzt.sichtbar || (jetzt as typeof o).darstellung !== art) return; // überholt
    const erstes = a.koerperAnzahl() === 0;
    a.koerperSetzen(o.id, h.netz, jetzt.platzierung, { huelle: art, kantenSegmente: h.kanten });
    if (jetzt.farbe) a.koerperFarbeSetzen?.(o.id, jetzt.farbe);
    a.platzierungSetzen(o.id, jetzt.platzierung);
    angezeigt.set(o.id, quelle(o)!);
    fangpunkteSetzen(o.id, { fangpunkte: [] }, jetzt.platzierung, jetzt.name);
    anzeigeAktualisieren();
    if (erstes) a.alles();
    einpassenWennBereit();
  };

  // Gemeinsamer Geometrie-/Kanten-/Fangpunkt-Cache je Komponenten-Signatur: alle Instanzen derselben Komponente
  // übergeben exakt dieselbe Netz-Referenz an ansicht2.koerperSetzen → gemeinsamer GPU-Puffer und gemeinsamer BVH!
  const netzIds = new WeakMap<NetzDaten, number>();
  let naechsteNetzId = 1;
  const netzSchluessel = (n: NetzDaten): number => {
    let id = netzIds.get(n);
    if (!id) {
      id = naechsteNetzId++;
      netzIds.set(n, id);
    }
    return id;
  };
  const KOMP_CACHE_MAX = 128;
  const KOMP_FANG_MAX = 512;
  const komponentenNetze = new Map<string, Promise<{ netz: Netz; kantenSegmente: Float32Array }>>();
  const komponentenNetzHolen = (
    schluessel: string,
    blaetter: ReturnType<typeof instanzBlaetter>,
  ): Promise<{ netz: Netz; kantenSegmente: Float32Array }> => {
    let eintrag = komponentenNetze.get(schluessel);
    if (eintrag) {
      // LRU aktualisieren
      komponentenNetze.delete(schluessel);
      komponentenNetze.set(schluessel, eintrag);
      return eintrag;
    }
    eintrag = (async () => {
      const posTeile: Float32Array[] = [];
      const normTeile: Float32Array[] = [];
      const idxTeile: Uint32Array[] = [];
      const kantenTeile: Float32Array[] = [];
      const fangpunkte: Netz["fangpunkte"] = [];
      let punktOffset = 0;
      for (const b of blaetter) {
        const m = b.platzierung;
        const gesp = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0;
        let pos: Float32Array;
        let norm: Float32Array;
        let idx: Uint32Array;
        let kSegs: Float32Array[] = [];
        if (b.objekt.art === "koerper") {
          const n = await tessellieren(b.objekt.handle, "anzeige");
          pos = n.positionen;
          norm = n.normalen;
          idx = n.indizes;
          for (const kt of n.kanten) {
            const pts = kt.punkte;
            if (pts.length >= 6) {
              const seg = new Float32Array((pts.length / 3 - 1) * 6);
              for (let i = 0; i + 3 < pts.length; i += 3) {
                const p1 = anwenden(m, [pts[i], pts[i + 1], pts[i + 2]]);
                const p2 = anwenden(m, [pts[i + 3], pts[i + 4], pts[i + 5]]);
                const j = (i / 3) * 6;
                seg.set(p1, j);
                seg.set(p2, j + 3);
              }
              kSegs.push(seg);
            }
          }
          if (fangpunkte.length < KOMP_FANG_MAX) {
            for (const fp of n.fangpunkte) {
              if (fangpunkte.length >= KOMP_FANG_MAX) break;
              fangpunkte.push({ art: fp.art, p: anwenden(m, fp.p), tag: fp.tag });
            }
          }
        } else {
          const n = await netzAnzeige(b.objekt.netz);
          pos = n.netz.positionen;
          norm = n.netz.normalen;
          idx = n.netz.indizes;
          if (n.kanten.length) {
            const seg = new Float32Array(n.kanten.length);
            for (let i = 0; i < n.kanten.length; i += 3) {
              seg.set(anwenden(m, [n.kanten[i], n.kanten[i + 1], n.kanten[i + 2]]), i);
            }
            kSegs.push(seg);
          }
        }
        const pNeu = new Float32Array(pos.length);
        const nNeu = new Float32Array(norm.length);
        for (let i = 0; i < pos.length; i += 3) {
          pNeu.set(anwenden(m, [pos[i], pos[i + 1], pos[i + 2]]), i);
          const nv = normaleAnwenden(m, [norm[i], norm[i + 1], norm[i + 2]]);
          const nl = Math.hypot(nv[0], nv[1], nv[2]) || 1;
          nNeu[i] = nv[0] / nl;
          nNeu[i + 1] = nv[1] / nl;
          nNeu[i + 2] = nv[2] / nl;
        }
        const iNeu = new Uint32Array(idx.length);
        for (let i = 0; i + 2 < idx.length; i += 3) {
          iNeu[i] = idx[i] + punktOffset;
          iNeu[i + 1] = idx[gesp ? i + 2 : i + 1] + punktOffset;
          iNeu[i + 2] = idx[gesp ? i + 1 : i + 2] + punktOffset;
        }
        posTeile.push(pNeu);
        normTeile.push(nNeu);
        idxTeile.push(iNeu);
        kantenTeile.push(...kSegs);
        punktOffset += pos.length / 3;
      }
      const concatF = (ls: Float32Array[]) => {
        const len = ls.reduce((s, x) => s + x.length, 0);
        const out = new Float32Array(len);
        let off = 0;
        for (const x of ls) (out.set(x, off), (off += x.length));
        return out;
      };
      const concatU = (ls: Uint32Array[]) => {
        const len = ls.reduce((s, x) => s + x.length, 0);
        const out = new Uint32Array(len);
        let off = 0;
        for (const x of ls) (out.set(x, off), (off += x.length));
        return out;
      };
      const netz: Netz = {
        positionen: concatF(posTeile),
        normalen: concatF(normTeile),
        indizes: concatU(idxTeile),
        flaechen: [],
        kanten: [],
        fangpunkte,
        toleranz: 0.05,
      };
      return { netz, kantenSegmente: concatF(kantenTeile) };
    })().catch((err) => {
      komponentenNetze.delete(schluessel);
      throw err;
    });
    komponentenNetze.set(schluessel, eintrag);
    if (komponentenNetze.size > KOMP_CACHE_MAX) {
      const aeltester = komponentenNetze.keys().next().value;
      if (aeltester !== undefined) komponentenNetze.delete(aeltester);
    }
    return eintrag;
  };

  const zeichneInstanz = async (o: InstanzObjekt) => {
    if (!o.sichtbar) {
      fangpunkteVergessen(o.id);
      angezeigt.delete(o.id);
      return a.entfernen(o.id);
    }
    const szStart = zustand.peek().szene;
    const blaetter = instanzBlaetter(szStart, { id: o.id, komponente: o.komponente, platzierung: EINS, farbe: o.farbe });
    if (!blaetter.length) {
      fangpunkteVergessen(o.id);
      angezeigt.delete(o.id);
      return a.entfernen(o.id);
    }
    const schluessel = blaetter
      .map((b) => `${b.objekt.art}:${b.objekt.art === "koerper" ? b.objekt.handle : netzSchluessel(b.objekt.netz)}:${b.platzierung.join(",")}`)
      .join("|");
    const geteilt = await komponentenNetzHolen(schluessel, blaetter);
    const jetzt = zustand.peek().szene.objekte.get(o.id);
    if (jetzt?.art !== "instanz" || !jetzt.sichtbar) return;
    a.koerperSetzen(o.id, geteilt.netz, jetzt.platzierung, { netzkoerper: true, kantenSegmente: geteilt.kantenSegmente });
    if (jetzt.farbe ?? blaetter[0]?.farbe) a.koerperFarbeSetzen?.(o.id, jetzt.farbe ?? blaetter[0]!.farbe!);
    a.platzierungSetzen(o.id, jetzt.platzierung);
    fangpunkteSetzen(o.id, geteilt.netz, jetzt.platzierung, jetzt.name);
    anzeigeAktualisieren();
  };

  const zeichneObjekt = async (o: SzObjekt) => {
    if (o.art === "instanz") return zeichneInstanz(o);
    if ((o.art === "koerper" || o.art === "netz") && o.darstellung && o.sichtbar) return zeichneHuelle(o, o.darstellung);
    if (o.art === "netz") return zeichneNetz(o);
    if (!("handle" in o)) return;
    if (!o.sichtbar) {
      fangpunkteVergessen(o.id); // Unsichtbares fängt nicht
      angezeigt.delete(o.id);
      return a.entfernen(o.id);
    }
    const n = await tessellieren(o.handle, anzeigeQualitaet(o));
    const jetzt = zustand.peek().szene.objekte.get(o.id);
    // inzwischen überholt: anderes Netz, unsichtbar, als Hüllkörper gezeigt (der Quader ist meist vor dem Netz fertig –
    // großer Import, gleich „Hüllkörper zeigen“) oder in anderer Feinheit bestellt (bearbeitet)
    if (!jetzt || !("handle" in jetzt) || jetzt.handle !== o.handle || !jetzt.sichtbar || darstellungVon(jetzt) !== null || anzeigeQualitaet(jetzt) !== anzeigeQualitaet(o)) return;
    const erstes = a.koerperAnzahl() === 0;
    if (o.art === "koerper") a.koerperSetzen(o.id, n, jetzt.platzierung);
    else a.linienSetzen(o.id, "kurve", n.kanten.map((x) => x.punkte));
    if (jetzt.art === "koerper" && jetzt.farbe) a.koerperFarbeSetzen?.(o.id, jetzt.farbe);
    a.platzierungSetzen(o.id, jetzt.platzierung);
    angezeigt.set(o.id, o.handle);
    fangAnmelden(jetzt, n);
    anzeigeAktualisieren();
    if (erstes && o.art === "koerper") a.alles(); // erstes Teil: heranzoomen
    einpassenWennBereit();
  };

  const aus = [
    beiSchritt((e) => {
      if (e.art !== "schritt" || !["transform.muster", "bearbeiten.ausschnitt"].includes(aktiverBefehl.peek()?.id ?? "")) {
        if (e.zustand.szene !== einpassen) einpassen = null;
        return;
      }
      einpassen = e.zustand.szene;
      einpassenWennBereit();
    }),
    effect(() => {
      if (!kernBereit.value) return;
      const s = zustand.value.szene;
      const d = unterschied(vorher, s);
      for (const id of d.entfernt) {
        a.entfernen(id);
        angezeigt.delete(id);
        fangpunkteVergessen(id);
      }
      for (const id of d.neu) void zeichneObjekt(s.objekte.get(id)!);
      const da = new Set(a.ids());
      for (const id of d.geaendert) {
        const alt = vorher.objekte.get(id)!, neu = s.objekte.get(id)!;
        const gleicheDarstellung = darstellungVon(alt) === darstellungVon(neu) && anzeigeQualitaet(alt) === anzeigeQualitaet(neu);
        if ("handle" in alt && "handle" in neu && alt.handle === neu.handle && alt.sichtbar === neu.sichtbar && gleicheDarstellung && da.has(id)) {
          a.platzierungSetzen(id, neu.platzierung); // nur verschoben: kein neues Netz
          if (neu.art === "koerper" && alt.art === "koerper" && neu.farbe !== alt.farbe) a.koerperFarbeSetzen?.(id, neu.farbe);
          if (darstellungVon(neu)) fangpunkteSetzen(id, { fangpunkte: [] }, neu.platzierung, neu.name);
          else void tessellieren(neu.handle, anzeigeQualitaet(neu)).then((n) => zustand.peek().szene.objekte.get(id) === neu && fangAnmelden(neu, n));
        } else if (alt.art === "netz" && neu.art === "netz" && alt.netz === neu.netz && alt.sichtbar === neu.sichtbar && gleicheDarstellung && da.has(id)) a.platzierungSetzen(id, neu.platzierung);
        else if (alt.art === "instanz" && neu.art === "instanz" && alt.komponente === neu.komponente && alt.sichtbar === neu.sichtbar && alt.farbe === neu.farbe && da.has(id)) a.platzierungSetzen(id, neu.platzierung);
        else void zeichneObjekt(neu);
      }
      // Wenn sich eine Komponente oder eines ihrer Quell-Objekte geändert hat, alle Instanzen live aktualisieren
      const geaenderteQuellen = new Set([...d.geaendert, ...d.entfernt]);
      const betroffene = betroffeneKomponenten(s, geaenderteQuellen);
      if (vorher.komponenten !== s.komponenten || betroffene.size > 0) {
        const schon = new Set([...d.neu, ...d.geaendert]);
        for (const o of s.objekte.values()) {
          if (o.art !== "instanz" || schon.has(o.id)) continue;
          if (vorher.komponenten !== s.komponenten || betroffene.has(o.komponente)) void zeichneInstanz(o);
        }
      }
      vorher = s;
    }),

    // Anzeige-Lagen (Ziehen, wartende Übernahmen) – nach jeder Szenenänderung und jeder Vorschau-Bewegung
    effect(() => {
      void zustand.value;
      void ausstehendeLagen.value;
      void vorschauBewegung.value;
      void vorschauPlatzierungen.value;
      void regionen.value;
      anzeigeAktualisieren();
    }),

    // Regionen (abgeleitet, nicht in der Szene)
    effect(() => {
      if (!kernBereit.value) return;
      const rs = regionen.value;
      const ids = new Set(rs.map((r) => r.id));
      for (const id of a.ids()) if (id.startsWith("region:") && !ids.has(id)) a.entfernen(id);
      for (const r of rs)
        void tessellieren(r.handle).then((n) => {
          if (regionen.peek().some((x) => x.id === r.id && x.handle === r.handle)) a.linienSetzen(r.id, "region", n.kanten.map((x) => x.punkte), n);
        });
    }),

    // Hervorhebung: ein gezogener, noch nicht gewählter Körper wirkt schon gewählt
    effect(() => {
      const vor = vorschauAuswahl.value;
      a.hervorhebungSetzen(hervorhebung(vor ? { objekte: [...vor], teile: [] } : zustand.value.auswahl));
    }),
    effect(() => a.hilfslinienSetzen(hilfslinien.value)),
    effect(() => a.farbigeLinienSetzen?.(hilfslinienFarbig.value)),
    effect(() => {
      const s = freiformAktiv.value;
      const pv = freiformPinselVorschau.value;
      const hoverP = freiformHoverGriff.value;
      const sz = zustand.value.szene;
      if (!s) {
        a.freiformOverlaySetzen?.(null);
        return;
      }
      const o = sz.objekte.get(s.objektId);
      if (!o || o.art !== "netz") {
        a.freiformOverlaySetzen?.(null);
        return;
      }
      const kaefig = s.untermodus === "kaefig" ? o.freiform?.kaefig : undefined;
      const gitter = s.untermodus === "gitter" ? o.freiform?.gitter : undefined;
      const pinselRing = s.untermodus === "pinsel" && pv && pv.objektId === s.objektId
        ? { punkt: pv.punkt, normale: pv.normale, radius: pv.radius, symmetrieX: pv.symmetrieX }
        : undefined;
      let weichZentrum: Vec3 | null = null;
      if (s.weicherZugAktiv) {
        if (gitter) {
          const idxs = gitter.auswahl?.length ? gitter.auswahl : hoverP !== null ? [hoverP] : [];
          if (idxs.length > 0) {
            let sx = 0, sy = 0, sz0 = 0;
            for (const i of idxs) {
              sx += gitter.punkte[i * 3] ?? 0;
              sy += gitter.punkte[i * 3 + 1] ?? 0;
              sz0 += gitter.punkte[i * 3 + 2] ?? 0;
            }
            weichZentrum = [sx / idxs.length, sy / idxs.length, sz0 / idxs.length];
          }
        } else if (kaefig) {
          const idxs = o.freiform?.auswahl?.art === "punkt" && o.freiform.auswahl.elemente.length
            ? o.freiform.auswahl.elemente
            : hoverP !== null ? [hoverP] : [];
          if (idxs.length > 0) {
            let sx = 0, sy = 0, sz0 = 0;
            for (const i of idxs) {
              sx += kaefig.positionen[i * 3] ?? 0;
              sy += kaefig.positionen[i * 3 + 1] ?? 0;
              sz0 += kaefig.positionen[i * 3 + 2] ?? 0;
            }
            weichZentrum = [sx / idxs.length, sy / idxs.length, sz0 / idxs.length];
          }
        }
      }
      const weicherZug = s.weicherZugAktiv && (kaefig || gitter) && weichZentrum
        ? { zentrum: weichZentrum, radius: s.weicherZugRadius }
        : undefined;
      a.freiformOverlaySetzen?.({
        matrix: o.platzierung,
        kaefig,
        kaefigAuswahl: kaefig ? o.freiform?.auswahl : undefined,
        gitter,
        hoverPunkt: hoverP,
        symmetrieX: s.symmetrieX,
        weicherZug,
        pinselRing,
      });
    }),
    effect(() => a.sektorSetzen?.(drehSektor.value)),
    effect(() => {
      const p = meldung.value?.punkt;
      a.hilfspunkteSetzen([...hilfspunkte.value, ...(p ? [p] : [])]);
    }),
    effect(() => {
      const h = vorschauKoerper.value;
      const m = vorschauMatrix.value;
      if (h === null) return a.vorschauSetzen(null);
      void tessellieren(h, "vorschau").then((n) => vorschauKoerper.peek() === h && a.vorschauSetzen(n, m));
    }),
    // Vorschau-Liste – sind alle Netze schon da, sofort (Kopie folgt der Maus ohne Warten), sonst nach dem Rechnen
    effect(() => {
      const liste = vorschauListe.value;
      const eintrag = (e: (typeof liste)[number], n: Netz) => ({ netz: n, matrix: e.matrix ?? null, stil: e.stil ?? ("vorschau" as const) });
      const sofort = liste.map((e) => fertigeNetze.get(listenSchluessel(e.handle)));
      if (sofort.every((n) => n !== undefined)) return a.vorschauListeSetzen?.(liste.map((e, i) => eintrag(e, sofort[i]!)));
      void Promise.all(liste.map((e) => tessellieren(e.handle, listenSchluessel(e.handle).endsWith("anzeige") ? "anzeige" : "vorschau"))).then(
        (n) => vorschauListe.peek() === liste && a.vorschauListeSetzen?.(liste.map((e, i) => eintrag(e, n[i]))),
        () => {},
      );
    }),
    effect(() => a.ausblenden(vorschauErsetzt.value)),
    effect(() => a.ausblendenListe?.(vorschauErsetztListe.value)),
    effect(() => void (a.ebene = konstruktionsEbene.value)),
    // Greifen/Verschieben: der Modus entscheidet Hover, Kantenvorrang und Ziehen (nur Körper-Modus); Gizmo an der
    // Auswahl (bzw. am gezogenen Körper); Gesperrtes zieht nicht (Cursor not-allowed); Gruppen
    // tönen gemeinsam
    effect(() => void (a.modus = auswahlModus.value)),
    effect(() => {
      const z = zustand.value;
      a.ziehbar = bewegteIds(z.szene, (vorschauAuswahl.value ?? z.auswahl.objekte).filter((id) => beweglich(z.szene, id)));
    }),
    effect(() => {
      const s = zustand.value.szene;
      if (s === szeneFuerSperren) return; // nur eine Auswahländerung
      szeneFuerSperren = s;
      const gesperrt = new Set<string>();
      for (const o of s.objekte.values()) if (o.gesperrt) gesperrt.add(o.id);
      a.gesperrt = gesperrt;
      a.verbund = verbundKarte(s);
    }),
    // Farb-Tokens: einmal beim Binden, danach bei jedem Themenwechsel (das Thema setzt die CSS-Variablen; gelesen
    // wird im nächsten Bild, wenn sie gelten)
    effect(() => {
      void einstellungen.value.oberflaeche;
      void thema.value; // 1.0: auch der Wechsel hell/dunkel des Systems („folgt dem System“)
      if (typeof requestAnimationFrame === "undefined") return a.farbenNeuLesen();
      const r = requestAnimationFrame(() => a.farbenNeuLesen());
      return () => cancelAnimationFrame(r);
    }),
    // Maus-Navigation: ein Wechsel der Belegung in den Einstellungen wirkt sofort
    effect(() => {
      void mausPreset.value;
      a.mausNeu();
    }),
    // Ansicht → Orthografisch (Strg+5), Raster (die Linien; Achsen bleiben), Lineal
    effect(() => a.orthoSetzen?.(orthoAn.value)),
    // Maß-Etiketten folgen der Kamera
    effect(() => void (a.onKamera = () => kameraTakt.value++)),
    // Schnittregler – die Ansicht schneidet bei der Höhe; sie meldet den Höhenbereich der sichtbaren Körper, der Stand wird hineingeklemmt
    effect(() => a.schnittSetzen(schnittEbene.value)),
    effect(
      () =>
        void (a.onZBereich = (b) => {
          schnittBereich.value = b;
          const neu = schnittMitBereich(schnitt.peek(), b);
          if (neu !== schnitt.peek()) schnitt.value = neu;
        }),
    ),
    effect(() => void (a.rasterZeigen = rasterAn.value)),
    effect(() => {
      if (!linealAn.value) {
        a.onLineal = undefined;
        lineal.value = null;
        return;
      }
      a.onLineal = (l) => (lineal.value = l);
      lineal.value = a.linealBerechnen?.() ?? null;
    }),
    effect(() => {
      const b = aktiverBefehl.value;
      a.befehlAktiv = !!b;
      a.transformAktiv = !!b && b.id.startsWith("transform.");
      merkpunkteLeeren(); // Merkpunkte verfallen am Befehlsende (und gelten nie in den nächsten hinein)
    }),
    // Die Befehlssuche deckt die Ansicht zu: Die Maus gilt sofort als weg, nicht erst mit dem pointerleave des Browsers
    // (im Zug bleibt alles stehen – der Zeiger ist dort eingefangen und meldet sich mit der nächsten Bewegung selbst)
    effect(() => {
      if (sucheOffen.value) untracked(() => void (a.zugGedrueckt || a.zeigerVergessen()));
    }),
    effect(() => a.fangLinienSetzen(fangHilfe.value.linien)),
    // Strich (Trimmen): endet seine Frage (Enter, anderer Befehl), verfällt er sofort – nie in die nächste Frage hinein
    effect(() => {
      void anforderung.value;
      if (strichJetzt && !strichFrage()) strichAbbrechen();
    }),
    // Konstruktionsebenen: aus der Ableitung (app/ebenen.ts); ausgeblendet über das Auge bzw. Ansicht → Ebenen
    // Skizzen: Anzeige aus dem Modell (Welt-Polylinien, kein Kernaufruf), im Skizzenmodus vorn und nach
    // Bestimmtheit gefärbt; Fang aus dem Modell (Ecken, Linienmitten, Zentren, exakte Linien/Kreise)
    effect(() => {
      const s = zustand.value.szene;
      const aktivId = skizzeAktiv.value;
      void skizzenStand.value;
      const vorschau = skizzenVorschau.value;
      const warnung = skizzenWarnung.value; // abgelehnte Bedingung: Beteiligte 1 s rot
      const ueber = skizzenHover.value; // überfahrenes Bedingungssymbol: Beteiligte leuchten
      const teile = zustand.value.auswahl.teile;
      const da = new Set<string>();
      for (let o of s.objekte.values()) {
        if (o.art !== "skizze") continue;
        if (!o.sichtbar) continue;
        da.add(o.id);
        if (vorschau?.id === o.id) o = { ...o, modell: vorschau.modell }; // Ziehen: das gelöste Modell, ohne Kern
        const aktiv = o.id === aktivId;
        const st = aktiv ? skizzenStatus(o.modell) : null;
        const gewaehlt = new Set(teile.filter((t) => t.objekt === o.id && t.art === "element").map((t) => t.tag));
        const rot = new Set(warnung?.id === o.id ? warnung.elemente : []);
        const hervor = new Set(aktiv && ueber?.id === o.id ? ueber.elemente : []);
        const schluessel = [o.modell, o.ebene, aktiv, st?.geladen, [...gewaehlt].join(","), [...rot].join(","), [...hervor].join(",")];
        const alt = skizzenGezeigt.get(o.id);
        if (alt && alt.length === schluessel.length && alt.every((x, i) => x === schluessel[i])) continue;
        skizzenGezeigt.set(o.id, schluessel);
        const elemente = weltPolylinien(o).map((e) => ({ n: e.n, punkte: e.punkte, hilfs: e.hilfs, ton: rot.has(e.n) ? ("konflikt" as const) : (st?.elemente.get(e.n) ?? (st?.freiheitsgrade === 0 && st.geladen ? "fest" : "frei")) }));
        a.skizzeSetzen(o.id, { elemente, aktiv, gewaehlt, ...(hervor.size && { hervor }) });
        const f = fangDaten(o);
        fangpunkteSetzen(o.id, f, EINS, o.name);
        fangExaktSetzen(o.id, exakteKanten(o), EINS);
      }
      for (const id of [...skizzenGezeigt.keys()])
        if (!da.has(id)) {
          skizzenGezeigt.delete(id);
          if (!s.objekte.has(id) || s.objekte.get(id)?.art === "skizze") {
            a.entfernen(id);
            fangpunkteVergessen(id);
          }
        }
    }),
    // Trimmen: das Teilstück unter dem Zeiger
    effect(() => {
      const p = trimmHervorhebung.value;
      a.trimmSetzen?.(p);
    }),
    effect(() => {
      const s = zustand.value.szene;
      const anz = ebenenAnzeige.value;
      const zeigen = einstellungen.value.ebenenZeigen;
      const da = new Set<string>();
      for (const o of s.objekte.values()) {
        if (o.art !== "ebene") continue;
        if (!o.sichtbar || !zeigen) {
          a.entfernen(o.id);
          continue;
        }
        const d = anz.get(o.id);
        da.add(o.id);
        a.ebeneSetzen(o.id, { name: o.name, ebene: d?.ebene ?? o.ebene, mitte: d?.mitte ?? o.ebene.ursprung, groesse: d?.groesse ?? o.groesse ?? 100, ...((o.verwaist || d?.verwaist) && { verwaist: d?.verwaist ?? tr("Bezug verloren") }) });
      }
      for (const id of ebenenGezeigt) if (!da.has(id) && !s.objekte.get(id)) a.entfernen(id);
      ebenenGezeigt = da;
    }),
    effect(() => {
      const f = anforderung.value;
      a.achse = f?.achse ?? null;
      a.zugEbene = f?.zugEbene ?? null;
      a.ignorieren = new Set(f?.fangOhne ?? []);
      a.achsLinieSetzen?.(f?.zugEbene && f.achse ? f.achse : null);
      if (f?.zugEbene) a.neuAuswerten?.(); // neue Zugebene/Achse: an der stehenden Maus neu auswerten
      if (!f) zeiger.value = null;
    }),
    // Ein Loslassen kam vor der ersten Frage des Zugs (ein voriger transform.* räumte noch auf, Drehen/Skalieren
    // maßen erst die Hülle): jetzt beantworten
    effect(() => {
      const f = anforderung.value;
      const z = zugJetzt;
      if (!z?.ende || !f?.zug || aktiverBefehl.peek()?.id !== z.id) return;
      const e = z.ende;
      z.ende = null;
      if (!getippt.peek()) bewegungBeantworten(f, { ...e.t, mod: e.mod });
    }),
  ];

  // Zeigerstelle für den Greifpunkt von G (fang.ts greifpunkt): die letzte Mausstelle über der Ansicht
  let letzteMaus: { x: number; y: number; mod?: ZeigerMod } | null = null;

  // Hilfsfunktionen für 60-FPS-Freiform-Live-Zug (Pinsel + Gummi-Gitter + Käfig)
  const strahlAufEbene = (strahl: { ursprung: Vec3; richtung: Vec3 }, ebene: { ursprung: Vec3; normale: Vec3 }): Vec3 | null => {
    const [ox, oy, oz] = strahl.ursprung;
    const [dx, dy, dz] = strahl.richtung;
    const [nx, ny, nz] = ebene.normale;
    const denom = dx * nx + dy * ny + dz * nz;
    if (Math.abs(denom) < 1e-6) return null;
    const t = ((ebene.ursprung[0] - ox) * nx + (ebene.ursprung[1] - oy) * ny + (ebene.ursprung[2] - oz) * nz) / denom;
    if (t < 0) return null;
    return [ox + dx * t, oy + dy * t, oz + dz * t];
  };

  const liveHindernisFeld = (platzierung: Matrix4): { feld: HindernisFeld | null; ids: string[] } => {
    const s = freiformAktiv.peek();
    if (!s || !s.schutzAktiv) return { feld: null, ids: [] };
    const sz = zustand.peek().szene;
    const ids = hindernisIdsFuerSitzung(sz, s);
    if (ids.length === 0) return { feld: null, ids: [] };
    const teile: { netz: NetzDaten; platzierung: Matrix4 }[] = [];
    for (const id of ids) {
      const ho = sz.objekte.get(id);
      if (!ho) continue;
      if (ho.art === "netz") {
        teile.push({ netz: ho.netz, platzierung: ho.platzierung });
      } else if (ho.art === "koerper") {
        const fn = fertigeNetze.get(`${ho.handle}|anzeige`) ?? fertigeNetze.get(`${ho.handle}|vorschau`);
        if (fn) teile.push({ netz: { positionen: fn.positionen, indizes: fn.indizes }, platzierung: ho.platzierung });
      }
    }
    return { feld: teile.length > 0 ? hindernisFeldAusNetzen(platzierung, teile) : null, ids };
  };

  const naechsterFreiformGriff = (
    punkte: readonly number[],
    matrix: Matrix4,
    bildschirm: { x: number; y: number },
    maxPx = 14,
  ): number | null => {
    const n = Math.floor(punkte.length / 3);
    let best: number | null = null;
    let bestD = maxPx;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const w = anwenden(matrix, [punkte[o]!, punkte[o + 1]!, punkte[o + 2]!]);
      const bp = a.projizieren(w);
      if (!bp) continue;
      const d = Math.hypot(bp.x - bildschirm.x, bp.y - bildschirm.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  let pinselStrich: {
    objektId: string;
    pinsel: PinselArt;
    staerke: number;
    punkte: Vec3[];
    mod: ZeigerMod;
    sculpt: SculptNetz;
    anker: ZiehenAnker | null;
    ebene: { ursprung: Vec3; normale: Vec3 };
    startLokal: Vec3;
    letzterLokal: Vec3;
    invMatrix: Matrix4;
    feld: HindernisFeld | null;
    hindernisIds: string[];
    schutzAbstandMm: number;
    maske?: Float32Array;
  } | null = null;

  let griffZug: {
    art: "gitter" | "kaefig";
    objektId: string;
    punkte: number[];
    ebene: { ursprung: Vec3; normale: Vec3 };
    startLokal: Vec3;
    aktuellVersatz: Vec3;
    invMatrix: Matrix4;
    matrix: Matrix4;
    basisPos: Float32Array;
    startGitter?: VerformungsGitter;
    startKaefig?: KontrollKaefig;
    subdStufe: 0 | 1 | 2 | 3 | 4;
    feld: HindernisFeld | null;
    hindernisIds: string[];
    schutzAbstandMm: number;
  } | null = null;

  const freiformLiveZugAbbrechen = () => {
    if (griffZug) {
      const id = griffZug.objektId;
      griffZug = null;
      freiformZugAbbruchSetzen(null);
      a.netzLiveZuruecksetzen?.(id);
      a.zugBeenden?.();
    }
    if (pinselStrich) {
      const id = pinselStrich.objektId;
      pinselStrich = null;
      freiformZugAbbruchSetzen(null);
      a.netzLiveZuruecksetzen?.(id);
      a.zugBeenden?.();
    }
  };
  aus.push(
    () => freiformZugAbbruchSetzen(null),
    effect(() => {
      const s = freiformAktiv.value;
      if (griffZug && (!s || s.objektId !== griffZug.objektId || s.untermodus !== griffZug.art)) {
        freiformLiveZugAbbrechen();
      }
      if (pinselStrich && (!s || s.objektId !== pinselStrich.objektId || s.untermodus !== "pinsel")) {
        freiformLiveZugAbbrechen();
      }
    }),
  );

  // Alt + Mausrad im Freiform-Modus: Radius direkt in der 3D-Ansicht vergrößern/verkleinern
  const onFreiformRad = (e: WheelEvent) => {
    if (!(e.target instanceof HTMLCanvasElement)) return;
    const s = freiformAktiv.peek();
    if (!s || !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const faktor = e.deltaY < 0 ? 1.12 : 0.89;
    if (s.untermodus === "pinsel") {
      freiformAktualisieren({ pinselRadius: Math.max(2, Math.min(200, Math.round(s.pinselRadius * faktor))) });
    } else {
      freiformAktualisieren({
        weicherZugAktiv: true,
        weicherZugRadius: Math.max(4, Math.min(200, Math.round(s.weicherZugRadius * faktor))),
      });
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("wheel", onFreiformRad, { capture: true, passive: false });
    aus.push(() => window.removeEventListener("wheel", onFreiformRad, { capture: true }));
  }

  greifpunktFangenSetzen((ids) => (letzteMaus ? greifpunkt(a, letzteMaus, ids, letzteMaus.mod) : null));
  a.onZeigen = (t) => {
    letzteMaus = { ...t.bildschirm, ...(t.mod && { mod: t.mod }) };
    if (!aktiverBefehl.peek() && !ferngesteuert()) {
      const ffSitzung = freiformAktiv.peek();
      if (griffZug && ffSitzung && griffZug.objektId === ffSitzung.objektId) {
        const weltP = strahlAufEbene(t.strahl, griffZug.ebene);
        if (weltP) {
          const aktuellLokal = anwenden(griffZug.invMatrix, weltP);
          const versatz: Vec3 = [
            aktuellLokal[0] - griffZug.startLokal[0],
            aktuellLokal[1] - griffZug.startLokal[1],
            aktuellLokal[2] - griffZug.startLokal[2],
          ];
          griffZug.aktuellVersatz = versatz;
          const sym = { ...STANDARD_SYMMETRIE, x: ffSitzung.symmetrieX };
          if (griffZug.art === "gitter" && griffZug.startGitter) {
            const gNeu = gitterVerformen(griffZug.startGitter, {
              punkte: griffZug.punkte,
              versatz,
              weicherRadius: ffSitzung.weicherZugAktiv ? ffSitzung.weicherZugRadius : undefined,
              kurve: ffSitzung.kurve,
              symmetrie: sym,
            });
            const posNeu = gitterAuswerten(griffZug.basisPos, gNeu);
            if (griffZug.feld) griffZug.feld.punkteFreihaltenLokal(posNeu, griffZug.schutzAbstandMm);
            const ffObj = zustand.peek().szene.objekte.get(griffZug.objektId);
            if (ffObj?.art === "netz") {
              const sc = new SculptNetz(posNeu, ffObj.netz.indizes, false);
              a.netzLiveAktualisieren?.(griffZug.objektId, sc.positionen, sc.normalen);
              a.freiformOverlaySetzen?.({
                matrix: griffZug.matrix,
                gitter: gNeu,
                hoverPunkt: griffZug.punkte[0] ?? null,
                symmetrieX: ffSitzung.symmetrieX,
                ...(ffSitzung.weicherZugAktiv && { weicherZug: { zentrum: aktuellLokal, radius: ffSitzung.weicherZugRadius } }),
              });
            }
          } else if (griffZug.art === "kaefig" && griffZug.startKaefig) {
            const kNeu = kaefigKlonen(griffZug.startKaefig);
            weicherZugAnwenden(kNeu.positionen, {
              auswahlPunkte: griffZug.punkte,
              versatz,
              radius: ffSitzung.weicherZugAktiv ? ffSitzung.weicherZugRadius : 0.001,
              kurve: ffSitzung.kurve,
              symmetrie: sym,
            });
            const vorschauNetz = kaefigZuSubdNetz(kNeu, griffZug.subdStufe);
            if (griffZug.feld) griffZug.feld.punkteFreihaltenLokal(vorschauNetz.positionen, griffZug.schutzAbstandMm);
            const sc = new SculptNetz(vorschauNetz.positionen, vorschauNetz.indizes, false);
            a.netzLiveAktualisieren?.(griffZug.objektId, sc.positionen, sc.normalen);
            a.freiformOverlaySetzen?.({
              matrix: griffZug.matrix,
              kaefig: kNeu,
              kaefigAuswahl: { art: "punkt", elemente: griffZug.punkte },
              hoverPunkt: griffZug.punkte[0] ?? null,
              symmetrieX: ffSitzung.symmetrieX,
              ...(ffSitzung.weicherZugAktiv && { weicherZug: { zentrum: aktuellLokal, radius: ffSitzung.weicherZugRadius } }),
            });
          }
        }
        return;
      }

      if (pinselStrich && ffSitzung && pinselStrich.objektId === ffSitzung.objektId) {
        const s = pinselStrich;
        const sym = { ...STANDARD_SYMMETRIE, x: ffSitzung.symmetrieX };
        const klemmen = s.feld
          ? (pos: Float32Array, idx?: ArrayLike<number>, anz?: number) => {
              s.feld!.punkteFreihaltenLokal(pos, s.schutzAbstandMm, idx, anz);
            }
          : undefined;
        const opt = {
          pinsel: s.pinsel,
          radius: ffSitzung.pinselRadius,
          staerke: s.staerke,
          kurve: ffSitzung.kurve,
          symmetrie: sym,
          maske: s.maske,
          klemmen,
        };

        if (s.pinsel === "ziehen" || s.pinsel === "haken") {
          const weltP = strahlAufEbene(t.strahl, s.ebene);
          if (weltP) {
            const lokal = anwenden(s.invMatrix, weltP);
            if (s.pinsel === "ziehen" && s.anker) {
              const versatz: Vec3 = [lokal[0] - s.startLokal[0], lokal[1] - s.startLokal[1], lokal[2] - s.startLokal[2]];
              pinselZiehenBewegen(s.sculpt, s.anker, versatz, opt);
              if (s.punkte.length === 1) s.punkte.push(lokal);
              else s.punkte[1] = lokal;
              a.netzLiveAktualisieren?.(s.objektId, s.sculpt.positionen, s.sculpt.normalen);
            } else {
              const schritt = Math.max(0.5, ffSitzung.pinselRadius * 0.25);
              let dx = lokal[0] - s.letzterLokal[0];
              let dy = lokal[1] - s.letzterLokal[1];
              let dz = lokal[2] - s.letzterLokal[2];
              let rest = Math.hypot(dx, dy, dz);
              if (rest >= schritt) {
                while (rest >= schritt) {
                  const f = schritt / rest;
                  const bew: Vec3 = [dx * f, dy * f, dz * f];
                  const neuP: Vec3 = [s.letzterLokal[0] + bew[0], s.letzterLokal[1] + bew[1], s.letzterLokal[2] + bew[2]];
                  pinselTupfer(s.sculpt, s.letzterLokal, bew, opt);
                  s.letzterLokal = neuP;
                  dx = lokal[0] - s.letzterLokal[0];
                  dy = lokal[1] - s.letzterLokal[1];
                  dz = lokal[2] - s.letzterLokal[2];
                  rest = Math.hypot(dx, dy, dz);
                }
                s.punkte.push(lokal);
                a.netzLiveAktualisieren?.(s.objektId, s.sculpt.positionen, s.sculpt.normalen);
              }
            }
            freiformPinselVorschau.value = {
              objektId: s.objektId,
              punkt: lokal,
              normale: [0, 0, 1],
              radius: ffSitzung.pinselRadius,
              symmetrieX: ffSitzung.symmetrieX,
            };
          }
        } else if (t.objekt === s.objektId) {
          const lokal = anwenden(s.invMatrix, t.p);
          const treffer = s.sculpt.naechsterPunkt(lokal);
          if (treffer) {
            freiformPinselVorschau.value = {
              objektId: s.objektId,
              punkt: treffer.punkt,
              normale: treffer.normale,
              radius: ffSitzung.pinselRadius,
              symmetrieX: ffSitzung.symmetrieX,
            };
            const schritt = Math.max(0.5, ffSitzung.pinselRadius * 0.25);
            const ziel = treffer.punkt;
            let dx = ziel[0] - s.letzterLokal[0];
            let dy = ziel[1] - s.letzterLokal[1];
            let dz = ziel[2] - s.letzterLokal[2];
            let rest = Math.hypot(dx, dy, dz);
            if (rest >= schritt) {
              while (rest >= schritt) {
                const f = schritt / rest;
                const zwischenRoh: Vec3 = [s.letzterLokal[0] + dx * f, s.letzterLokal[1] + dy * f, s.letzterLokal[2] + dz * f];
                const zwischen = s.sculpt.naechsterPunkt(zwischenRoh)?.punkt ?? zwischenRoh;
                const bew: Vec3 = [zwischen[0] - s.letzterLokal[0], zwischen[1] - s.letzterLokal[1], zwischen[2] - s.letzterLokal[2]];
                pinselTupfer(s.sculpt, zwischen, bew, opt);
                s.letzterLokal = zwischen;
                dx = ziel[0] - s.letzterLokal[0];
                dy = ziel[1] - s.letzterLokal[1];
                dz = ziel[2] - s.letzterLokal[2];
                const neuRest = Math.hypot(dx, dy, dz);
                if (neuRest >= rest - 1e-4) break;
                rest = neuRest;
              }
              s.punkte.push(ziel);
              if (s.pinsel !== "maskieren") {
                a.netzLiveAktualisieren?.(s.objektId, s.sculpt.positionen, s.sculpt.normalen);
              } else {
                freiformMaske.value = { objektId: s.objektId, werte: new Float32Array(s.maske!) };
              }
            }
          }
        }
        return;
      }

      if (ffSitzung?.untermodus === "pinsel") {
        const ffObj = zustand.peek().szene.objekte.get(ffSitzung.objektId);
        if (ffObj?.art === "netz" && t.objekt === ffSitzung.objektId) {
          const lokal = anwenden(invers(ffObj.platzierung), t.p);
          const treffer = sculptNetzLesend(ffObj.netz).naechsterPunkt(lokal);
          if (treffer) {
            freiformPinselVorschau.value = {
              objektId: ffSitzung.objektId,
              punkt: treffer.punkt,
              normale: treffer.normale,
              radius: ffSitzung.pinselRadius,
              symmetrieX: ffSitzung.symmetrieX,
            };
          }
        } else {
          freiformPinselVorschau.value = null;
        }
      } else if (ffSitzung && (ffSitzung.untermodus === "gitter" || ffSitzung.untermodus === "kaefig")) {
        const ffObj = zustand.peek().szene.objekte.get(ffSitzung.objektId);
        if (ffObj?.art === "netz") {
          const liste = ffSitzung.untermodus === "gitter" ? ffObj.freiform?.gitter?.punkte : ffObj.freiform?.kaefig?.positionen;
          freiformHoverGriff.value = liste ? naechsterFreiformGriff(liste, ffObj.platzierung, t.bildschirm) : null;
        }
      } else if (freiformHoverGriff.peek() !== null) {
        freiformHoverGriff.value = null;
      }
      wandUnterZeiger(t);
    }
    const f = anforderung.peek();
    if (!f?.zugEbene) {
      // Wo die Maus ist (G: Basis bzw. der Körper darunter, wenn nichts gewählt ist)
      mausPunkt.value = t.art === "leer" ? null : t.p;
      mausObjekt.value = t.objekt && !t.objekt.startsWith("region:") ? t.objekt : null;
    }
    // Ferngesteuert: keine Vorschau, die der Mauszeiger des Zuschauers verschiebt
    if (!f?.punkt || ferngesteuert()) {
      zeiger.value = { x: t.bildschirm.x, y: t.bildschirm.y, p: t.art === "leer" ? null : t.p, fang: null };
      return;
    }
    const p = punktMitFang(a, t, f);
    // Zeiger über dem Horizont oder ungültiger Achsentreffer ohne echten 3D-Fangpunkt: Vorschau ruhig stehen lassen
    if (t.art === "leer" && !f.zugEbene && (!p.fang || p.fang === "Raster")) {
      zeiger.value = { x: t.bildschirm.x, y: t.bildschirm.y, p: null, fang: null };
      return;
    }
    const bild = p.fang && p.fang !== "Raster" ? a.projizieren(p.p) : null;
    zeiger.value = { x: t.bildschirm.x, y: t.bildschirm.y, p: p.p, fang: bild ? { art: p.fang!, text: p.fangText ?? p.fang!, x: bild.x, y: bild.y } : null };
    if (strichJetzt) {
      if (strichFrage() !== f || !f.strich) return void strichAbbrechen(); // die Frage des Strichs ist vorbei
      // je Bild ein Punkt, aber erst ab 2 px Abstand – die Vorschau rechnet den ganzen Strich neu
      const l = strichJetzt.punkte.at(-1)?.bildschirm;
      if (l && Math.hypot(t.bildschirm.x - l.x, t.bildschirm.y - l.y) < 2) return;
      strichJetzt.punkte.push({ ...p, bildschirm: t.bildschirm });
      f.strich(strichJetzt.punkte);
      return;
    }
    f.beiBewegung?.(p);
  };
  a.onVerlassen = () => {
    mausPunkt.value = null;
    mausObjekt.value = null;
    letzteMaus = null;
  };

  a.onKlick = (t, mod) => {
    if (ferngesteuert()) return; // Wächter: weder Antwort noch Auswahl (der Fern-Befehl liest sie)
    const f = anforderung.peek();
    if (f?.punkt) {
      if (f.zugEbene) return bewegungBeantworten(f, t);
      const p = punktMitFang(a, t, f);
      if (t.art === "leer" && (!p.fang || p.fang === "Raster")) return;
      antworten({ art: "punkt", punkt: p });
      return;
    }
    if (mod.doppelt) {
      // Konstruktionsebene: ihr Befehl im Bearbeiten-Modus; sonst eine Ebene tiefer (Gruppen)
      const o = t.art === "ebene" && t.objekt ? zustand.peek().szene.objekte.get(t.objekt) : undefined;
      if (o?.art === "ebene" && o.bezug) return void ebeneStarten(o);
      // Skizze: Doppelklick auf ein Element öffnet sie, ins Leere verlässt den Skizzenmodus
      const sk = t.objekt ? zustand.peek().szene.objekte.get(t.objekt) : undefined;
      if (sk?.art === "skizze") {
        skizzeBetreten(sk.id);
        if (t.kante !== undefined) auswahlKlick(t, { umschalt: false, strg: false });
        return;
      }
      if (skizzeAktiv.peek() && (t.art === "leer" || t.art === "bett")) return void skizzeVerlassen();
      // 1.7: Doppelklick auf ein beliebiges STL-/Freiform-Netz startet direkt das Modellieren; ins Leere beendet es
      if (sk?.art === "netz") {
        freiformBetreten(sk.id);
        return;
      }
      if (freiformAktiv.peek() && (t.art === "leer" || t.art === "bett")) return void freiformVerlassen();
      return void doppelklickHaken?.(t, mod);
    }
    // Freiform-Gummi-Gitter: Klick auf einen Kontrollpunkt wählt ihn (Umschalt/Strg erweitert/entfernt)
    const ffSitzung = freiformAktiv.peek();
    if (ffSitzung?.untermodus === "gitter" && !aktiverBefehl.peek()) {
      const ffObj = zustand.peek().szene.objekte.get(ffSitzung.objektId);
      const gitter = ffObj?.art === "netz" ? ffObj.freiform?.gitter : undefined;
      if (ffObj?.art === "netz" && gitter) {
        const griff = naechsterFreiformGriff(gitter.punkte, ffObj.platzierung, t.bildschirm);
        if (griff !== null) {
          const alt = new Set(gitter.auswahl ?? []);
          if (mod.strg) alt.delete(griff);
          else if (mod.umschalt) {
            if (alt.has(griff)) alt.delete(griff);
            else alt.add(griff);
          } else {
            alt.clear();
            alt.add(griff);
          }
          const z = zustand.peek();
          const ffNeu = { ...ffObj.freiform!, gitter: { ...gitter, auswahl: [...alt] } };
          uebernehmen(tr("Gitter-Auswahl"), { ...z, szene: { ...z.szene, objekte: new Map(z.szene.objekte).set(ffObj.id, { ...ffObj, freiform: ffNeu }) } }, true);
          return;
        }
      }
    }
    // Freiform-Käfigmodus: Klick auf das aktive Freiform-Objekt wählt Punkt, Kante oder Fläche über freiform.auswahl
    if (ffSitzung?.untermodus === "kaefig" && t.objekt === ffSitzung.objektId && !aktiverBefehl.peek()) {
      const ffObj = zustand.peek().szene.objekte.get(ffSitzung.objektId);
      if (ffObj?.art === "netz" && ffObj.freiform?.kaefig) {
        const lokal = anwenden(invers(ffObj.platzierung), t.p);
        void starten("freiform.auswahl", {
          parameter: {
            ziel: ffSitzung.objektId,
            elementArt: ffSitzung.auswahlArt,
            treffer: lokal,
            modus: mod.umschalt ? "dazu" : mod.strg ? "abziehen" : "ersetzen",
          },
        });
        return;
      }
    }
    auswahlKlick(t, mod);
  };

  // Rechtsklick ohne Zug: ohne Befehl wird das Objekt darunter vorher gewählt (wie Plasticity), dann das Menü
  a.onKontext = (t, x, y) => {
    if (ferngesteuert()) return;
    // Bewegung (G, Umschalt+D, Zug nach dem Tippen): Rechtsklick bricht ab wie Esc
    if (anforderung.peek()?.zugEbene && aktiverBefehl.peek()) return void abbrechen("nutzer");
    if (!aktiverBefehl.peek() && t.objekt && !zustand.peek().auswahl.objekte.includes(t.objekt)) auswahlKlick(t, { umschalt: false, strg: false });
    kontextHaken?.(t, x, y);
  };

  // ── Direkt anfassen: Wandpfeil und Kantengriff ─────────────────────────────────────────────
  // Wandpfeil: im Körper-Modus über der überfahrenen ebenen oder zylindrischen Fläche des allein gewählten Körpers (nicht Netz, nicht
  // gesperrt); steht der Zeiger auf dem Pfeil selbst, bleibt er. Im Flächen-Modus fest an der ersten gewählten ebenen
  // Fläche (alle gewählten Flächen gehen mit). Kantengriff: im Kanten-Modus an der ersten gewählten Kante, wenn alle
  // gewählten Kanten zu einem Körper gehören. Die Kern-Info kommt aus dem Zwischenspeicher (infos.ts) – fehlt sie
  // noch, erscheint der Griff beim nächsten Zeigen bzw. sobald sie da ist.
  let wandFlaechen: Teilauswahl[] = [];
  const infoDa = signal(0); // eine fehlende Kern-Info ist angekommen: Griffe neu setzen
  const infoHolen = (h: Handle) => void infoVon(h).then(() => infoDa.value++, () => {});
  let kantenGriff: { objekt: string; kanten: number[] } | null = null;
  const koerperFuer = (id: string | undefined) => {
    const o = id ? zustand.peek().szene.objekte.get(id) : undefined;
    return o?.art === "koerper" && !o.gesperrt && o.sichtbar ? o : null;
  };
  const wandSetzen = (teile: Teilauswahl[], ziel: ReturnType<typeof wandZiel>) => {
    wandFlaechen = ziel ? teile : [];
    a.direktSetzen?.("wand", ziel);
  };
  let letzterWandTreffer: Treffer | null = null;
  const wandUnterZeiger = (t: Treffer): void => {
    if (auswahlModus.peek() !== "koerper") return; // Flächen-Modus: fest an der Auswahl (Effekt unten)
    if (a.zeigerAufDirekt === "wand") return; // auf dem Pfeil: stehen lassen
    const w = zustand.peek().auswahl;
    const o = w.objekte.length === 1 && w.teile.length === 0 ? koerperFuer(w.objekte[0]) : null;
    if (!o || t.objekt !== o.id || t.flaeche === undefined) return wandSetzen([], null);
    const i = infoFertig(o.handle);
    letzterWandTreffer = t;
    // Info noch nicht da: beim Eintreffen an derselben Zeigerstelle nachholen (sonst erst bei der nächsten Bewegung)
    if (!i) return void infoVon(o.handle).then(() => letzterWandTreffer === t && !aktiverBefehl.peek() && wandUnterZeiger(t), () => {});
    const tag = t.flaeche;
    // an runden Flächen steht der Pfeil radial an der Zeigerstelle – über derselben Fläche bleibt er stehen,
    // sonst liefe er der Maus auf dem Weg zum Pfeil davon
    if (wandFlaechen.length === 1 && wandFlaechen[0].objekt === o.id && wandFlaechen[0].tag === tag) return;
    wandSetzen([{ objekt: o.id, art: "flaeche", tag }], wandZiel(i, tag, o.platzierung, t.p));
  };
  aus.push(
    effect(() => {
      const z = zustand.value;
      const m = auswahlModus.value;
      const b = aktiverBefehl.value;
      void kernBereit.value;
      void infoDa.value;
      kantenGriff = null;
      a.direktSetzen?.("kante", null);
      if (b) return wandSetzen([], null);
      const flaechen = z.auswahl.teile.filter((x) => x.art === "flaeche" && koerperFuer(x.objekt));
      // Körper-Modus: jede Änderung (andere Auswahl, neue Geometrie) nimmt den Pfeil weg – der nächste Hover setzt ihn
      // an der richtigen Stelle neu, statt ihn an der alten Wand stehen zu lassen
      wandSetzen([], null);
      if (m === "flaeche" && flaechen.length) {
        const o = koerperFuer(flaechen[0].objekt)!;
        const i = infoFertig(o.handle);
        if (i) wandSetzen(flaechen, wandZiel(i, flaechen[0].tag, o.platzierung));
        else infoHolen(o.handle);
      }
      const kanten = z.auswahl.teile.filter((x) => x.art === "kante");
      if (m === "kante" && kanten.length && kanten.every((x) => x.objekt === kanten[0].objekt)) {
        const o = koerperFuer(kanten[0].objekt);
        if (!o) return;
        const i = infoFertig(o.handle);
        if (!i) return infoHolen(o.handle);
        const ziel = kantenZiel(i, kanten[0].tag, o.platzierung);
        if (!ziel) return;
        kantenGriff = { objekt: o.id, kanten: kanten.map((x) => x.tag) };
        a.direktSetzen?.("kante", ziel);
      }
    }),
  );
  // Start eines direkten Griffs: Zug (Wert folgt der Maus) oder Klick (nur das Feld)
  const direktParameter = (g: DirektArt, t: Treffer | null): Record<string, unknown> | null => {
    const ziel = a.direktZiel?.(g);
    if (!ziel) return null;
    let basis = ziel.punkt;
    if (t) {
      const strahl = new THREE.Ray(new THREE.Vector3(...t.strahl.ursprung), new THREE.Vector3(...t.strahl.richtung).normalize());
      const roh = zugRohwert(strahl, new THREE.Vector3(...ziel.punkt), { achse: new THREE.Vector3(...ziel.richtung).normalize() });
      if (!roh) return null;
      const p = new THREE.Vector3(...ziel.punkt).add(roh);
      basis = [p.x + 0, p.y + 0, p.z + 0];
    }
    if (g === "wand") return wandFlaechen.length ? ({ flaechen: wandFlaechen, griff: true, basis, normale: ziel.richtung, mitte: ziel.punkt, ...(!t && { zahl: true }) } satisfies VersatzParameter) : null;
    return kantenGriff ? { kanten: kantenGriff.kanten, objekt: kantenGriff.objekt, griff: true, basis, richtung: ziel.richtung, mitte: ziel.punkt, ...(!t && { zahl: true }) } : null;
  };
  const direktId = (g: DirektArt) => (g === "wand" ? VERSATZ_ID : "bearbeiten.rundung");

  // ── Zeiger-Automat ──────────────────────────────────────────────────────────
  // Wer gezogen wird: Gizmo → die Auswahl (bzw. der schon gezogene Körper); Körper → die Auswahl, wenn er darin
  // liegt, sonst er allein (mit seiner Gruppe); Gesperrtes nie
  const gizmoIds = () => {
    const z = zustand.peek();
    return (vorschauAuswahl.peek() ?? z.auswahl.objekte).filter((id) => beweglich(z.szene, id));
  };
  const greifbar = (id: string): string[] => {
    const z = zustand.peek();
    if (!beweglich(z.szene, id)) return [];
    const ids = z.auswahl.objekte.includes(id) ? auswahlErweitern(z.szene, z.auswahl.objekte) : auswahlErweitern(z.szene, [id]);
    return ids.filter((x) => beweglich(z.szene, x));
  };
  const zugStarten = (p: ZugParameter | DrehParameter | SkalierParameter, id = ZIEHEN_ID): ZugEntscheidung => {
    if (!befehl(id)?.ausfuehren) return id === ZIEHEN_ID ? "rechteck" : "klick"; // nicht angemeldet: wie ohne Zeiger-Automat
    const lauf = starten(id, { parameter: p });
    const z: NonNullable<typeof zugJetzt> = { id, lauf, ende: null };
    zugJetzt = z;
    const vorbei = () => {
      if (zugJetzt !== z) return;
      zugJetzt = null;
      a.zugBeenden?.();
    };
    void lauf.then(vorbei, vorbei);
    return "zug";
  };

  a.onZugStart = (z: ZugStart): ZugEntscheidung => {
    if (ferngesteuert()) return "klick"; // onKlick ignoriert ihn ohnehin; die Kamera bleibt frei
    const f = anforderung.peek();
    if (f?.punkt && f.strich && !f.zugEbene) {
      // Strich (Trimmen): ab der Druckstelle sammeln, die Frage bleibt offen bis zum Loslassen
      strichJetzt = { punkte: [{ ...punktMitFang(a, z.treffer, f), bildschirm: z.treffer.bildschirm }], frage: f.beantworten };
      f.strich(strichJetzt.punkte);
      return "zug";
    }
    // Maus-Preset „einfach“: Ziehen im Leeren oder auf dem Boden dreht die Ansicht (mit Umschalt/Strg bleibt das Rechteck).
    // Ein Klick ohne Ziehen beantwortet eine Punktfrage weiter; Ziehen auf einem Teil zieht es wie bisher.
    const t = z.treffer;
    if (z.art === "koerper" && (t.art === "leer" || t.art === "bett") && !f?.zug && !f?.zugEbene && linksImLeeren(mausPreset.peek(), z.mod) === "drehen") return "kamera";
    if (f?.punkt) return "klick"; // das Loslassen beantwortet die Frage (auch G: Klick setzt)
    const b = aktiverBefehl.peek();
    if (b && !b.id.startsWith("transform.")) return "rechteck";
    if (z.art === "griff" && istDirekt(z.griff)) {
      const p = direktParameter(z.griff, z.treffer);
      return p ? zugStarten(p as unknown as ZugParameter, direktId(z.griff)) : "klick";
    }
    const griff = z.griff as GriffArt | undefined; // Wandpfeil und Kantengriff sind oben schon behandelt
    if (z.art === "griff" && griff) {
      const ids = gizmoIds();
      // Ring → Drehen um seine Achse, Würfel → Skalieren: gemessen im Bild ab der Druckstelle
      if (istRing(griff)) {
        if (ids.length === 0) return "klick";
        const mitte = a.auswahlMitte?.(ids);
        return zugStarten({ ids, griff: griff, start: z.treffer.bildschirm, ...(mitte && { mitte }) } satisfies DrehParameter, DREHEN_ID);
      }
      if (griff === "skal") return ids.length === 0 ? "klick" : zugStarten({ ids, start: z.treffer.bildschirm } satisfies SkalierParameter, SKALIEREN_ID);
      const basis = griffBasis(griff, z.treffer, a.gizmoUrsprung?.() ?? null);
      if (ids.length === 0 || !basis) return "klick"; // ohne Messwert an der Startstelle kein Zug (der Griff schluckt den Druck)
      return zugStarten({ ids, basis, griff: griff, ...(z.mod.alt && { kopie: true }) });
    }
    // Skizzenmodus: Punkt oder Element der aktiven Skizze ziehen (Löser)
    const sk = skizzeAktiv.peek();
    if (sk && z.treffer.objekt === sk && z.treffer.kante !== undefined && !z.mod.umschalt && !z.mod.strg)
      return zugStarten({ skizze: sk, element: z.treffer.kante, start: z.treffer.p } satisfies SkizzeZiehenParameter as unknown as ZugParameter, SKIZZE_ZIEHEN_ID);
    // 1.7: Freiform-Gummi-Gitter & Käfig: direktes Greifen und 60-FPS-Ziehen von Kontrollpunkten im Viewport
    const ffSitzung = freiformAktiv.peek();
    if (ffSitzung && (ffSitzung.untermodus === "gitter" || ffSitzung.untermodus === "kaefig") && !b && !z.mod.umschalt && !z.mod.strg) {
      const ffObj = zustand.peek().szene.objekte.get(ffSitzung.objektId);
      if (ffObj?.art === "netz") {
        const gitter = ffSitzung.untermodus === "gitter" ? ffObj.freiform?.gitter : undefined;
        const kaefig = ffSitzung.untermodus === "kaefig" ? ffObj.freiform?.kaefig : undefined;
        const liste = gitter ? gitter.punkte : kaefig?.positionen;
        const griff = liste ? naechsterFreiformGriff(liste, ffObj.platzierung, t.bildschirm) : null;
        if (griff !== null && liste) {
          const wahlAlt = gitter
            ? (gitter.auswahl ?? [])
            : ffObj.freiform?.auswahl?.art === "punkt"
              ? ffObj.freiform.auswahl.elemente
              : [];
          const aktivePunkte = wahlAlt.includes(griff) ? wahlAlt : [griff];
          const startLokal: Vec3 = [liste[griff * 3]!, liste[griff * 3 + 1]!, liste[griff * 3 + 2]!];
          const startWelt = anwenden(ffObj.platzierung, startLokal);
          const ebene = zugEbeneFuer(a.blickRichtung?.() ?? null, startWelt);
          const { feld, ids } = liveHindernisFeld(ffObj.platzierung);
          griffZug = {
            art: gitter ? "gitter" : "kaefig",
            objektId: ffObj.id,
            punkte: aktivePunkte,
            ebene,
            startLokal,
            aktuellVersatz: [0, 0, 0],
            invMatrix: invers(ffObj.platzierung),
            matrix: ffObj.platzierung,
            basisPos: gitter ? gitterBasisHolen(ffObj.id, ffObj.netz.positionen, gitter) : ffObj.netz.positionen,
            ...(gitter && { startGitter: gitter }),
            ...(kaefig && { startKaefig: kaefig }),
            subdStufe: ffObj.freiform?.subdStufe ?? 2,
            feld,
            hindernisIds: ids,
            schutzAbstandMm: ffSitzung.schutzAbstandMm,
          };
          freiformZugAbbruchSetzen(freiformLiveZugAbbrechen);
          return "zug";
        }
      }
    }
    // Freiform-Pinselmodus: 60-FPS-Live-Sculpting (1 Delta-Undo-Schritt beim Loslassen, inkl. Ziehen/Haken ins Leere!)
    if (ffSitzung?.untermodus === "pinsel" && t.objekt === ffSitzung.objektId && !b) {
      const ffObj = zustand.peek().szene.objekte.get(ffSitzung.objektId);
      if (ffObj?.art === "netz") {
        const invMatrix = invers(ffObj.platzierung);
        const sculpt = sculptNetzBearbeitbar(ffObj.netz);
        const lokalRoh = anwenden(invMatrix, t.p);
        const startLokal = sculpt.naechsterPunkt(lokalRoh)?.punkt ?? lokalRoh;
        const startWelt = anwenden(ffObj.platzierung, startLokal);
        const ebene = zugEbeneFuer(a.blickRichtung?.() ?? null, startWelt);
        const pinsel: PinselArt = z.mod.umschalt ? "glaetten" : ffSitzung.pinselArt;
        const staerke = (z.mod.strg ? -1 : 1) * ffSitzung.pinselStaerke;
        const { feld, ids } = liveHindernisFeld(ffObj.platzierung);
        const maske =
          pinsel === "maskieren"
            ? maskeHolen(ffObj.id, sculpt.punktAnzahl)
            : freiformMaske.peek()?.objektId === ffObj.id && freiformMaske.peek()?.werte.length === sculpt.punktAnzahl
              ? freiformMaske.peek()!.werte
              : undefined;
        const sym = { ...STANDARD_SYMMETRIE, x: ffSitzung.symmetrieX };
        const anker =
          pinsel === "ziehen"
            ? pinselZiehenStart(sculpt, startLokal, {
                pinsel,
                radius: ffSitzung.pinselRadius,
                staerke,
                kurve: ffSitzung.kurve,
                symmetrie: sym,
                maske,
              })
            : null;
        if (pinsel !== "ziehen" && pinsel !== "haken") {
          pinselTupfer(sculpt, startLokal, [0, 0, 0], {
            pinsel,
            radius: ffSitzung.pinselRadius,
            staerke,
            kurve: ffSitzung.kurve,
            symmetrie: sym,
            maske,
            ...(feld && {
              klemmen: (pos, idx, anz) => {
                feld.punkteFreihaltenLokal(pos, ffSitzung.schutzAbstandMm, idx, anz);
              },
            }),
          });
          if (pinsel !== "maskieren") a.netzLiveAktualisieren?.(ffObj.id, sculpt.positionen, sculpt.normalen);
          else freiformMaske.value = { objektId: ffObj.id, werte: new Float32Array(maske!) };
        }
        pinselStrich = {
          objektId: ffSitzung.objektId,
          pinsel,
          staerke,
          punkte: [startLokal],
          mod: z.mod,
          sculpt,
          anker,
          ebene,
          startLokal,
          letzterLokal: startLokal,
          invMatrix,
          feld,
          hindernisIds: ids,
          schutzAbstandMm: ffSitzung.schutzAbstandMm,
          maske,
        };
        freiformZugAbbruchSetzen(freiformLiveZugAbbrechen);
        return "zug";
      }
    }
    if (z.mod.umschalt || z.mod.strg) return "rechteck"; // Auswahl ändern: Rechteck hinzufügen/entfernen, auch über Körpern
    const m = a.modus;
    if ((m !== "koerper" && m !== "kurve") || !t.objekt || t.art !== m) return "rechteck";
    const ids = greifbar(t.objekt);
    if (ids.length === 0) return "rechteck";
    // Greifpunkt: ein eigener Fangpunkt der Stufe 1 im Radius um die Druckstelle – Ecke greifen, auf Ecke ziehen
    const basis = greifpunkt(a, t.bildschirm, ids, z.mod, t.objekt && t.flaeche !== undefined ? { objekt: t.objekt, tag: t.flaeche } : undefined) ?? t.p;
    return zugStarten({ ids, basis, ebene: zugEbeneFuer(a.blickRichtung?.() ?? null, basis), ...(z.mod.alt && { kopie: true }) });
  };

  a.onZugEnde = (t, mod) => {
    if (strichJetzt) {
      const f = strichFrage();
      const punkte = f?.strich ? [...strichJetzt.punkte, punktMitFang(a, t, f)] : null;
      strichJetzt = null;
      if (punkte && !ferngesteuert()) antworten({ art: "strich", punkte });
      return;
    }
    if (griffZug) {
      const gz = griffZug;
      griffZug = null;
      freiformZugAbbruchSetzen(null);
      const ffSitzung = freiformAktiv.peek();
      const bewegt = Math.hypot(gz.aktuellVersatz[0], gz.aktuellVersatz[1], gz.aktuellVersatz[2]) > 1e-4;
      if (ffSitzung && bewegt) {
        if (gz.art === "gitter") {
          void starten("freiform.gitter", {
            parameter: {
              ziel: gz.objektId,
              aktion: "ziehen",
              punkte: gz.punkte,
              versatz: gz.aktuellVersatz,
              ...(ffSitzung.weicherZugAktiv && { weicherRadius: ffSitzung.weicherZugRadius }),
              kurve: ffSitzung.kurve,
              symmetrieX: ffSitzung.symmetrieX,
              ...(gz.hindernisIds.length > 0 && { hindernisse: gz.hindernisIds, schutzAbstandMm: gz.schutzAbstandMm }),
            },
          }).finally(() => a.netzLiveZuruecksetzen?.(gz.objektId));
        } else {
          void starten("freiform.verformen", {
            parameter: {
              ziel: gz.objektId,
              art: "weicherZug",
              ...(gz.punkte.length === 0 && { anker: gz.startLokal }),
              punkte: gz.punkte,
              versatz: gz.aktuellVersatz,
              radius: ffSitzung.weicherZugAktiv ? ffSitzung.weicherZugRadius : 0.001,
              kurve: ffSitzung.kurve,
              symmetrieX: ffSitzung.symmetrieX,
              ...(gz.hindernisIds.length > 0 && { hindernisse: gz.hindernisIds, schutzAbstandMm: gz.schutzAbstandMm }),
            },
          }).finally(() => a.netzLiveZuruecksetzen?.(gz.objektId));
        }
      } else {
        a.netzLiveZuruecksetzen?.(gz.objektId);
      }
      return;
    }
    if (pinselStrich) {
      const strich = pinselStrich;
      pinselStrich = null;
      freiformZugAbbruchSetzen(null);
      const ffSitzung = freiformAktiv.peek();
      if (strich.pinsel === "maskieren") {
        a.netzLiveZuruecksetzen?.(strich.objektId);
        return;
      }
      if (ffSitzung && strich.punkte.length > 0) {
        // Einheitlicher Befehlsweg: Viewport-Pinselstrich läuft über den registrierten Befehl freiform.pinsel
        void starten("freiform.pinsel", {
          parameter: {
            ziel: strich.objektId,
            pinsel: strich.pinsel,
            radius: ffSitzung.pinselRadius,
            staerke: strich.staerke,
            kurve: ffSitzung.kurve,
            symmetrieX: ffSitzung.symmetrieX,
            aufOberflaecheProjizieren: strich.pinsel !== "ziehen" && strich.pinsel !== "haken",
            bahn: strich.punkte,
            ...(strich.maske && { maske: strich.maske }),
            ...(strich.hindernisIds.length > 0 && {
              hindernisse: strich.hindernisIds,
              schutzAbstandMm: strich.schutzAbstandMm,
            }),
          },
        }).finally(() => a.netzLiveZuruecksetzen?.(strich.objektId));
      } else {
        a.netzLiveZuruecksetzen?.(strich.objektId);
      }
      return;
    }
    const z = zugJetzt;
    if (!z || ferngesteuert()) return;
    if (getippt.peek()) return; // nach dem Tippen übernimmt das Loslassen nicht – Enter oder ein Klick
    const f = anforderung.peek();
    if (f?.zug && aktiverBefehl.peek()?.id === z.id) bewegungBeantworten(f, { ...t, mod });
    else z.ende = { t, mod }; // die erste Frage steht noch aus
  };
  a.onZugAbbruch = () => {
    if (griffZug || pinselStrich) {
      freiformLiveZugAbbrechen();
    }
    if (strichAbbrechen()) return;
    if (zugJetzt && aktiverBefehl.peek()?.id === zugJetzt.id) abbrechen("nutzer");
  };
  // Klick ohne Zug auf einen Pfeil: Zahleneingabe für diese Achse (die Auswahl bleibt). Die Ebenen-Quadrate sind
  // nur zum Ziehen: sie liegen klein mitten im Körper, ein Klick dort meint fast immer den Körper – er ändert nichts
  // (auch keine Auswahl), statt überraschend eine Eingabe zu öffnen.
  // Ring bzw. Würfel: Winkel bzw. Faktor tippen.
  a.onGriffKlick = (g) => {
    if (ferngesteuert() || aktiverBefehl.peek()) return;
    if (istDirekt(g)) {
      const p = direktParameter(g, null);
      if (p && befehl(direktId(g))?.ausfuehren) void starten(direktId(g), { parameter: p });
      return;
    }
    const ids = gizmoIds();
    if (ids.length === 0) return;
    if (istRing(g)) {
      const mitte = a.auswahlMitte?.(ids);
      return void (befehl(DREHEN_ID)?.ausfuehren && starten(DREHEN_ID, { parameter: { ids, griff: g, zahl: true, ...(mitte && { mitte }) } satisfies DrehParameter }));
    }
    if (g === "skal") return void (befehl(SKALIEREN_ID)?.ausfuehren && starten(SKALIEREN_ID, { parameter: { ids, zahl: true } satisfies SkalierParameter }));
    const o = a.gizmoUrsprung?.() ?? null;
    if (!griffAchse(g) || !o) return;
    void starten(ZIEHEN_ID, { parameter: { ids, basis: o, griff: g, zahl: true } satisfies ZugParameter });
  };

  a.onRechteck = (p, q, mod) => {
    if (ferngesteuert()) return;
    // 1.7: Freiform-Gummi-Gitter oder Käfig: Rechteck wählt alle Kontrollpunkte im Rahmen
    const ffS = freiformAktiv.peek();
    if (ffS && (ffS.untermodus === "gitter" || ffS.untermodus === "kaefig")) {
      const ffObj = zustand.peek().szene.objekte.get(ffS.objektId);
      if (ffObj?.art === "netz") {
        const gitter = ffS.untermodus === "gitter" ? ffObj.freiform?.gitter : undefined;
        const kaefig = ffS.untermodus === "kaefig" ? ffObj.freiform?.kaefig : undefined;
        const liste = gitter ? gitter.punkte : kaefig?.positionen;
        if (liste) {
          const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);
          const treffer: number[] = [];
          const nP = Math.floor(liste.length / 3);
          for (let i = 0; i < nP; i++) {
            const w = anwenden(ffObj.platzierung, [liste[i * 3]!, liste[i * 3 + 1]!, liste[i * 3 + 2]!]);
            const bp = a.projizieren(w);
            if (bp && bp.x >= x0 && bp.x <= x1 && bp.y >= y0 && bp.y <= y1) treffer.push(i);
          }
          if (gitter) {
            const alt = new Set(gitter.auswahl ?? []);
            const neu = mod.strg
              ? [...alt].filter((i) => !treffer.includes(i))
              : mod.umschalt
                ? [...new Set([...alt, ...treffer])]
                : treffer;
            const z = zustand.peek();
            const ffNeu = { ...ffObj.freiform!, gitter: { ...gitter, auswahl: neu } };
            uebernehmen(tr("Gitter-Auswahl"), { ...z, szene: { ...z.szene, objekte: new Map(z.szene.objekte).set(ffObj.id, { ...ffObj, freiform: ffNeu }) } }, true);
          } else if (kaefig && treffer.length > 0) {
            void starten("freiform.auswahl", {
              parameter: {
                ziel: ffObj.id,
                elementArt: "punkt",
                indizes: treffer,
                modus: mod.strg ? "abziehen" : mod.umschalt ? "dazu" : "ersetzen",
              },
            });
          }
          return;
        }
      }
    }
    // Skizzenmodus: das Rechteck wählt Elemente der aktiven Skizze, die ganz darin liegen
    const sk = skizzeAktiv.peek();
    const so = sk ? zustand.peek().szene.objekte.get(sk) : undefined;
    if (so?.art === "skizze") {
      const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);
      const drin = (f: Float32Array) => {
        for (let i = 0; i + 2 < f.length; i += 3) {
          const b = a.projizieren([f[i], f[i + 1], f[i + 2]]);
          if (!b || b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) return false;
        }
        return true;
      };
      const neu: Teilauswahl[] = weltPolylinien(so).filter((e) => drin(e.punkte)).map((e) => ({ objekt: sk!, art: "element", tag: e.n }));
      const z = zustand.peek();
      const schl = (t: Teilauswahl) => `${t.objekt}|${t.art}|${t.tag}`;
      const neuS = new Set(neu.map(schl));
      const alt = z.auswahl.teile;
      const teile = mod.strg ? alt.filter((t) => !neuS.has(schl(t))) : mod.umschalt ? [...alt, ...neu.filter((t) => !alt.some((x) => schl(x) === schl(t)))] : neu;
      uebernehmen(tr("Auswahl"), { ...z, auswahl: { objekte: mod.umschalt || mod.strg ? z.auswahl.objekte : [], teile } }, true);
      return;
    }
    const ids = a.imRechteck(p, q).filter((id) => passtZumModus(id));
    const z = zustand.peek();
    const alt = z.auswahl.objekte;
    const objekte = mod.strg ? alt.filter((x) => !ids.includes(x)) : mod.umschalt ? [...new Set([...alt, ...ids])] : ids;
    uebernehmen(tr("Auswahl"), { ...z, auswahl: { objekte, teile: mod.umschalt || mod.strg ? z.auswahl.teile : [] } }, true);
  };

  return () => {
    for (const f of aus) f();
    blickRichtungSetzen(null);
    bildPunktSetzen(null);
    anzeigeMinZSetzen(null);
    greifpunktFangenSetzen(null);
    exaktAnfordernSetzen(null);
    a.onLineal = undefined;
    a.onRasterSchritt = undefined;
    lineal.value = null;
    aktiv = null;
  };
}

// Fixierte Konstruktionsebenen (ohne Bezug) ziehen wie Kurven; mit Bezug folgen sie ihm
const beweglich = (s: Szene, id: string) => {
  const o = s.objekte.get(id);
  return !!o && !o.gesperrt && (o.art === "koerper" || o.art === "kurve" || o.art === "netz" || ((o.art === "ebene" || o.art === "skizze") && !o.bezug));
};

// Punkt auf Pfeil-Achse bzw. Griff-Ebene unter dem Drücken – dort ist der Rohwert des Zugs 0 (kein Sprung beim
// Packen an der Pfeilspitze); null ohne Messwert (Strahl entlang der Achse, parallel zur Ebene)
function griffBasis(g: GriffArt, t: Treffer, ursprung: Vec3 | null): Vec3 | null {
  if (!ursprung) return null;
  const strahl = new THREE.Ray(new THREE.Vector3(...t.strahl.ursprung), new THREE.Vector3(...t.strahl.richtung).normalize());
  const u = new THREE.Vector3(...ursprung);
  const a = griffAchse(g);
  const roh = a ? zugRohwert(strahl, u, { achse: new THREE.Vector3(...(a === "x" ? [1, 0, 0] : a === "y" ? [0, 1, 0] : [0, 0, 1])) }) : zugRohwert(strahl, u, { normale: new THREE.Vector3(...griffEbene(g as "xy" | "xz" | "yz", ursprung).normale) });
  if (!roh) return null;
  const p = u.add(roh);
  return [p.x + 0, p.y + 0, p.z + 0];
}

function hervorhebung(w: Auswahl): Hervorhebung {
  const h: Hervorhebung = { objekte: new Set(w.objekte), flaechen: new Map(), kanten: new Map() };
  for (const t of w.teile) {
    if (t.art === "element") continue; // Skizzen-Elemente zeigt die Skizze selbst (skizzeSetzen)
    const m = t.art === "flaeche" ? h.flaechen : h.kanten;
    m.set(t.objekt, new Set([...(m.get(t.objekt) ?? []), t.tag]));
  }
  return h;
}

function passtZumModus(id: string): boolean {
  const m = auswahlModus.peek();
  if (id.startsWith("region:")) return m === "kurve" || m === "koerper";
  const o = zustand.peek().szene.objekte.get(id);
  return m === "kurve" ? o?.art === "kurve" || o?.art === "skizze" : o?.art === "koerper" || o?.art === "kurve" || o?.art === "skizze" || o?.art === "netz" || (m === "koerper" && o?.art === "ebene");
}

function auswahlKlick(t: Treffer, mod: { umschalt: boolean; strg: boolean }) {
  const z = zustand.peek();
  const m = auswahlModus.peek();
  let objekt: string | undefined;
  let teil: Teilauswahl | undefined;
  if (t.objekt) {
    // Skizzenmodus: ein Klick wählt ein Element der aktiven Skizze (Teilauswahl „element“)
    if (t.objekt === skizzeAktiv.peek() && t.kante !== undefined) teil = { objekt: t.objekt, art: "element", tag: t.kante };
    else if (m === "flaeche" && t.art === "koerper" && t.flaeche !== undefined) teil = { objekt: t.objekt, art: "flaeche", tag: t.flaeche };
    else if (m === "kante" && t.art === "koerper" && t.kante !== undefined) teil = { objekt: t.objekt, art: "kante", tag: t.kante };
    else if (passtZumModus(t.objekt) || t.art === "region") objekt = t.objekt;
  }
  const w = z.auswahl;
  let neu: Auswahl;
  const gleich = (a: Teilauswahl, b: Teilauswahl) => a.objekt === b.objekt && a.art === b.art && a.tag === b.tag;
  if (!objekt && !teil) neu = mod.umschalt || mod.strg ? w : { objekte: [], teile: [] };
  else if (teil) {
    const drin = w.teile.some((x) => gleich(x, teil!));
    const teile = mod.strg ? w.teile.filter((x) => !gleich(x, teil!)) : mod.umschalt ? (drin ? w.teile.filter((x) => !gleich(x, teil!)) : [...w.teile, teil]) : [teil];
    neu = { objekte: mod.umschalt || mod.strg ? w.objekte : [], teile };
  } else {
    const drin = w.objekte.includes(objekt!);
    const objekte = mod.strg ? w.objekte.filter((x) => x !== objekt) : mod.umschalt ? (drin ? w.objekte.filter((x) => x !== objekt) : [...w.objekte, objekt!]) : [objekt!];
    neu = { objekte, teile: mod.umschalt || mod.strg ? w.teile : [] };
  }
  if (neu !== w && JSON.stringify(neu) !== JSON.stringify(w)) uebernehmen(tr("Auswahl"), { ...z, auswahl: neu }, true);
}

// Testmodus (FORMWERK_TEST=1, wie window.__fwBefehlAnmelden in ReglerPanel.tsx): e2e/vorschau.spec.ts setzt die
// Vorschau-Liste aus einem Prüfbefehl heraus
// Ebenso e2e/netz.spec.ts: Netzkörper anlegen und bearbeiten (API von netz/objekte.ts), die Netz-Befehle anmelden,
// solange start.tsx sie noch nicht anmeldet
const netzTest = {
  anlegen: netzAnlegen, boolean: netzBoolean, reparieren: netzReparieren, schneiden: netzSchneiden, bericht: netzBerichtVon, befehleAnmelden: netzBefehleAnmelden,
  waehlen: (ids: string[]) => uebernehmen(tr("Auswahl"), { ...zustand.peek(), auswahl: { objekte: ids, teile: [] } }, true),
  pruefung: (id: string) => {
    const o = zustand.peek().szene.objekte.get(id);
    return o?.art === "netz" ? netzPruefen(o.netz) : null;
  },
};
declare global {
  interface Window {
    __fwVorschau?: { liste: typeof vorschauListe; ersetzt: typeof vorschauErsetztListe; batch: typeof batch };
    __fwNetz?: typeof netzTest;
  }
}
if (testmodus()) {
  window.__fwVorschau = { liste: vorschauListe, ersetzt: vorschauErsetztListe, batch };
  window.__fwNetz = netzTest;
}

// ── Größe in Weltlage (Eigenschaften; „Die Größe in den Eigenschaften kommt aus weltBox“) ──
// Achsenparallel heißt: jede Spalte der Drehung hat genau einen Eintrag ≠ 0 (Vierteldrehungen, Umdrehen in die
// Drucklage, Spiegeln, gleichmäßig skaliert). Dann bleiben die Ecken der Kern-Hülle (info, exakt) Ecken, und die
// Hülle der acht abgebildeten Ecken ist die exakte Weltgröße – ohne Kernaufruf. Bei schrägen Drehungen wäre sie zu
// groß: dort backt der Kern eine Kopie in Weltlage ein und misst sie (exakteWeltHuelle, wie transform.aufBett).
export function achsenparallel(m: Matrix4): boolean {
  const s = Math.max(...[0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => Math.abs(m[i])));
  if (!(s > 0)) return false;
  for (let spalte = 0; spalte < 3; spalte++) {
    let n = 0;
    for (let zeile = 0; zeile < 3; zeile++) if (Math.abs(m[spalte * 4 + zeile]) > 1e-9 * s) n++;
    if (n !== 1) return false;
  }
  return true;
}

export interface WeltHuelle {
  min: Vec3;
  max: Vec3;
}

// Hülle der acht Ecken einer lokalen Box unter m (exakt, wenn achsenparallel – sonst die zu große Hülle)
export function eckenHuelle(b: WeltHuelle, m: Matrix4): WeltHuelle {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < 8; e++) {
    const p = anwenden(m, [e & 1 ? b.max[0] : b.min[0], e & 2 ? b.max[1] : b.min[1], e & 4 ? b.max[2] : b.min[2]]);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  return { min, max };
}

// Hülle der Netz-Eckpunkte in Weltlage; null ohne Eckpunkte
export function netzHuelle(positionen: Float32Array, m: Matrix4): WeltHuelle | null {
  if (positionen.length < 3) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positionen.length; i += 3) {
    const x = positionen[i], y = positionen[i + 1], z = positionen[i + 2];
    for (let a = 0; a < 3; a++) {
      const w = m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a];
      if (w < min[a]) min[a] = w;
      if (w > max[a]) max[a] = w;
    }
  }
  return { min, max };
}

const groesseVon = (b: WeltHuelle): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

// Exakte Hülle eines Handles unter der Platzierung m: Kopie in Weltlage einbacken, dann info (min/max exakt). Die
// Kopie gehört niemandem – das nächste Kern-Aufräumen (zustand.ts aufraeumenPlanen) gibt sie frei, kein eigener Freigabe-Aufruf.
// Gemerkt je Handle und Matrix (Auswahl hin und her: ein Kernaufruf); ein Fehler wird nicht gemerkt.
const weltHuellen = new Map<string, Promise<WeltHuelle | null>>();
export function exakteWeltHuelle(h: Handle, m: Matrix4): Promise<WeltHuelle | null> {
  const schluessel = `${h}|${m.join(",")}`;
  let p = weltHuellen.get(schluessel);
  if (!p) {
    p = k()
      .anfrage("einbacken", { handle: h, matrix: m })
      .then(({ handle }) => k().anfrage("info", { handle })) // gleich im selben Mikrotask: vor jedem Aufräumen
      .then((i) => ([...i.min, ...i.max].every(Number.isFinite) ? { min: i.min, max: i.max } : null));
    weltHuellen.set(schluessel, p);
    p.catch(() => weltHuellen.delete(schluessel));
    if (weltHuellen.size > 64) weltHuellen.delete(weltHuellen.keys().next().value!);
  }
  return p;
}

// Größe eines Objekts in Weltlage aus seiner Kern-Hülle (info, lokal) und der Platzierung; Regionen (ohne Objekt)
// liegen schon in Weltlage. Schräg gedreht: null, bis die exakte Hülle da ist (kein kurz falscher Wert); scheitert
// der Kern, die Hülle des angezeigten Netzes (auf die Sehnentoleranz genau). null ohne gültige Hülle.
export function useWeltGroesse(o: SzObjekt | undefined, info: Pick<Info, "min" | "max"> | null): Vec3 | null {
  const handle = o && "handle" in o ? o.handle : undefined;
  const m = o?.platzierung;
  const schraeg = !!m && !achsenparallel(m);
  const bereit = kernBereit.value;
  const [welt, setWelt] = useState<{ handle: Handle; m: Matrix4; huelle: WeltHuelle | null } | null>(null);
  useEffect(() => {
    if (!schraeg || !bereit || handle === undefined || !m) return;
    let aktuell = true;
    exakteWeltHuelle(handle, m)
      .catch(() => null)
      .then(async (h) => h ?? netzHuelle((await tessellieren(handle)).positionen, m))
      .then(
        (huelle) => aktuell && setWelt({ handle, m, huelle }),
        () => {},
      );
    return () => void (aktuell = false);
  }, [handle, m, schraeg, bereit]);
  if (!info || ![...info.min, ...info.max].every(Number.isFinite)) return null;
  if (!m) return groesseVon(info);
  if (!schraeg) return groesseVon(eckenHuelle(info, m));
  return welt && welt.handle === handle && welt.m === m && welt.huelle ? groesseVon(welt.huelle) : null;
}
