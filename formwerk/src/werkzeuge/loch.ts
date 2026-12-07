// Rundes Loch mit freiem Durchmesser – der einfache Weg neben dem Assistenten für Schraubenlöcher (bohrung.ts):
// Fläche anklicken, Durchmesser tippen, „Loch bohren“. Das Loch geht immer durch bis zur Gegenseite; Tiefe, Normmaße,
// Senkungen und Zugaben bleiben dem Assistenten. Ein weiterer Klick versetzt das Loch, auch auf ein anderes Teil.
// Liegt die Achse flacher als 45°, wird das Loch zum Tropfen (Spitze nach oben, druckt ohne Stütze) – der zweite
// Schritt sagt das dazu.
// Bausteine wie beim Assistenten, nur importiert: Ort aus dem Klick (bohrung-ort.ts, Körper-lokal), Austritt per
// Strahl gegen das Anzeige-Netz (strahl.ts), ein Segment → Werkzeug (bohrgeometrie.ts) → Werkzeugbau (Teil-Cache,
// Belegung, Eigentumsregel) → ein Abziehen vom Ziel; übernommen flach wie die Bohrung (merkmale.ts), mit denselben
// Rollen „bohrung-<n>.wand“, damit Abfragen per Terminal das Loch finden.
// Die Datei steht im Wächter für Alltagssprache: sichtbare Texte ohne Fachwörter.

import { hilfslinien, vorschauErsetzt, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { Abbruch, type Anforderung, anforderung, type Antwort, type Kontext, meldung, type Punkt } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import { zahl } from "../daten/normteile.ts";
import type { Info, KoerperErgebnis, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt } from "../szene/szene.ts";
import { BohrFehler, lochPunkt, lochSystem, NEIGUNG_TROPFEN, type Segment, UEBERSTAND, werkzeuge } from "./bohrgeometrie.ts";
import { type BohrOrt, type Koerper, KoerperCache, type KoerperDaten, ortAusPunkt, ring } from "./bohrung-ort.ts";
import { mal, minus, punkt as skalar } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { durchgangsTiefeRing, quaderAustritt } from "./strahl.ts";
import { verdraengtFreigeben, type Werkzeugbau, werkzeugbauFuer } from "./werkzeugbau.ts";
import { tr } from "../sprache/sprache.ts";

export const LOCH_ID = "koerper.loch";
export const LOCH_VORGABE = 5; // mm, ohne Gedächtnis: jeder Start beginnt hier
const D_MIN = 0.1;
const D_MAX = 500;
// Das Werkzeug beginnt so weit vor der Fläche (mm): keine Werkzeugfläche genau in der Fläche des Ziels
const VOR_DER_FLAECHE = 0.1;

const HINWEIS_STELLE = tr("Klick auf die Fläche, in die das Loch soll");
const HINWEIS_DURCHMESSER = tr("Durchmesser tippen – „Loch bohren“ bohrt durch");
export const TROPFEN_SATZ = tr("Seitliche Löcher bekommen oben eine Spitze – so lassen sie sich ohne Stütze drucken");
const ERST_STELLE = tr("Erst die Fläche anklicken, in die das Loch soll");
const KEIN_AUSTRITT = tr("Hier kommt das Loch nirgends wieder heraus – eine andere Stelle anklicken");
const ZU_GROSS = tr("Das Loch wäre größer als das Teil – nimm einen kleineren Durchmesser");
const STL_TEIL = tr("In ein STL-Teil bohrt „Loch für eine Schraube“ – dieses Loch geht nur in Teile aus Formwerk");

export interface LochPlan {
  ziel: Koerper;
  daten: KoerperDaten;
  ort: Omit<BohrOrt, "kreise">;
  d: number; // Durchmesser in mm
}

// Geprüfter Plan: unveränderlich, gleiche Eingabe → dasselbe Objekt (Vorschau.passtZu vergleicht per Identität)
interface Geprueft extends LochPlan {
  readonly segmente: Segment[];
  readonly T: number; // Austritt in mm ab der Fläche
  readonly tropfen: boolean;
}

// Ein Segment durch bis zur nächsten Austrittsfläche. Der Austritt wird mit Strahlen am Rand gesucht (schräge
// Austrittsfläche: dort liegt der Rand tiefer), beim Tropfen am Rand der Spitze (r·√2); ohne Austritt auf dem Netz
// (offenes Netz) der Hüllquader – wie die Bohrung mit „Durch Wand“.
export function lochSegmente(p: LochPlan): { segmente: Segment[]; T: number; tropfen: boolean } | { grund: string } {
  const sys = p.ort.sys;
  const s = sys.massstab;
  const r = p.d / 2;
  const tropfen = Math.abs(sys.aZ) < NEIGUNG_TROPFEN;
  const rand = (tropfen ? r * Math.SQRT2 : r) * s;
  let T: number;
  let ueberstand: number;
  const w = durchgangsTiefeRing(p.daten.netz, sys, rand, "wand");
  if (w && w.tiefe > 1e-6) {
    T = w.tiefe / s;
    ueberstand = w.ueberstand / s;
  } else {
    const q = quaderAustritt(p.daten.info.min, p.daten.info.max, sys.ursprung, sys.achse);
    if (q === null || !(q > 1e-6)) return { grund: KEIN_AUSTRITT };
    T = q / s;
    ueberstand = UEBERSTAND;
  }
  const segment: Segment = tropfen
    ? { form: "tropfen", r, von: -VOR_DER_FLAECHE, bis: T + ueberstand, rolle: "schaft" }
    : { form: "zylinder", r, von: -VOR_DER_FLAECHE, bis: T + ueberstand, rolle: "schaft" };
  return { segmente: [segment], T, tropfen };
}

function pruefen(p: LochPlan): Geprueft | { grund: string } {
  const s = lochSegmente(p);
  return "grund" in s ? s : Object.freeze({ ...p, ...s });
}

// Das Loch nähme das ganze Teil weg: vom Körper bliebe nichts übrig
class ZuGross extends Error {
  constructor() {
    super(ZU_GROSS);
  }
}

// Werkzeug über den Werkzeugbau, dann ein Abziehen vom Ziel (lokal) – derselbe Weg wie die Bohrung (planRechnen).
// Die Sitzung hält das Werkzeug, bis der Boolean es verbraucht hat. Bleibt vom Körper nichts übrig (der Kern lässt leere
// Ergebnisse zu), wird das Ergebnis freigegeben und der Plan abgelehnt – für Vorschau und Bohren gleichermaßen.
async function lochRechnen(k: Kontext, wb: Werkzeugbau, p: Geprueft): Promise<KoerperErgebnis> {
  const ws = werkzeuge(p.segmente, p.ort.sys);
  const s = wb.sitzung();
  try {
    const hs = await Promise.all(ws.map((w) => s.werkzeug(w)));
    const r = await k.kern.anfrage("boolean", { art: "abziehen", ziel: p.ziel.handle, werkzeuge: hs }, { signal: k.signal });
    k.belegen(r.koerper);
    const rest = await k.kern.anfrage("info", { handle: r.koerper }, { signal: k.signal }).then((i) => i.volumen, (e: unknown) => (istAbbruch(e, k) ? Promise.reject(e) : 0));
    if (!(rest > Math.max(1e-6, p.daten.info.volumen * 1e-9))) {
      await verdraengtFreigeben(k, [r.koerper]);
      throw new ZuGross();
    }
    return r;
  } finally {
    s.abgeben();
  }
}

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Der Satz zu einer gescheiterten Rechnung – für die Vorschau und für „Loch bohren“ derselbe
const grundVon = (e: unknown) => (e instanceof ZuGross ? ZU_GROSS : tr`Das Loch ging hier nicht: ${fehlerText(e)} – eine andere Stelle anklicken`);
const istAbbruch = (e: unknown, k: Kontext) => k.signal.aborted || e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen";

// Durchmesser aus einer Antwort prüfen: Zahl in mm oder Grund. Zahlen kommen schon gelesen an (Leiste, Fern-Antwort –
// der Rahmen weist eine Feld-Antwort ohne Zahl ab). Die Grenzen sind die des Feldes: was beim Tippen schon gilt, gilt
// auch beim Bestätigen.
function durchmesserAus(wert: unknown): number | { grund: string } {
  const x = typeof wert === "number" ? wert : Number.NaN;
  if (Number.isNaN(x) || x <= 0) return { grund: tr("Der Durchmesser muss größer als 0 sein") };
  if (x < D_MIN) return { grund: tr`Der Durchmesser muss mindestens ${zahl(D_MIN)} mm sein` };
  if (x > D_MAX) return { grund: tr`Der Durchmesser darf höchstens ${zahl(D_MAX)} mm sein` };
  return x;
}

// Rollen wie bei der Bohrung: Zylinderflächen des neuen Körpers, deren Achse auf der Lochachse liegt
function lochRollen(alt: Koerper, neu: Koerper, fi: Info, vorher: Set<number>, neuTags: Set<number>, p: Geprueft): NonNullable<Koerper["rollen"]> {
  const nummer = Math.max(0, ...(alt.rollen ?? []).map((r) => Number(/^bohrung-(\d+)\./.exec(r.name)?.[1] ?? 0)));
  const sys = p.ort.sys;
  const aufAchse = (q: Vec3) => {
    const d = minus(q, sys.ursprung);
    return Math.hypot(...minus(d, mal(sys.achse, skalar(d, sys.achse)))) < 0.01;
  };
  const tags = fi.flaechen
    .filter((f) => f.typ === "zylinder" && (neuTags.has(f.tag) || !vorher.has(f.tag)))
    .filter((f) => (f.achse ? aufAchse(f.achse.punkt) && Math.abs(Math.abs(skalar(f.achse.richtung, sys.achse)) - 1) < 1e-6 : aufAchse(f.mitte)))
    .map((f) => f.tag);
  const rollen = [...(neu.rollen ?? [])];
  if (tags.length) rollen.push({ name: `bohrung-${nummer + 1}.wand`, tags }); // sprache: fest
  return rollen;
}

async function loch(k: Kontext): Promise<void> {
  const cache = new KoerperCache(k);
  const wb = werkzeugbauFuer(k);
  let d = LOCH_VORGABE;
  let plan: Geprueft | null = null; // gesetzter Ort mit dem gültigen Durchmesser
  let feld: number | null | undefined; // getippt, noch nicht bestätigt (beiEingabe)

  const v = new Vorschau<Geprueft, KoerperErgebnis>(
    (p) => lochRechnen(k, wb, p),
    (e) => void verdraengtFreigeben(k, [e.koerper]), // überholte Vorschau: Eigentumsregel, nie direkt freigeben
  );
  // Der Grund, warum es mit der getippten Eingabe nichts wird: als Ablehnung an der Frage (die Leiste zeigt ihn beim
  // Feld), solange er gilt – wird die Eingabe wieder gültig, nimmt der Befehl ihn zurück. Es wird nur zurückgenommen,
  // was hier gesetzt wurde. Bedient die Fernsteuerung, bleibt es eine Zeile in der Meldungsleiste: eine Ablehnung
  // läse ihr Client als Antwort auf seine letzte Eingabe.
  let gezeigterGrund: string | null = null;
  const grundZeigen = (text: string | null) => {
    if (k.quelle === "fern") {
      if (text === null) {
        if (gezeigterGrund !== null && meldung.peek()?.text === gezeigterGrund) meldung.value = null;
      } else meldung.value = { text, art: "warnung", fluechtig: true };
    } else if (text === null) {
      if (gezeigterGrund !== null) k.ablehnungZuruecknehmen?.(gezeigterGrund);
    } else if (text !== gezeigterGrund || anforderung.peek()?.abgelehnt?.grund !== text) k.ablehnen(text);
    gezeigterGrund = text;
  };
  v.onAenderung = (s) => {
    if (s.fehler) {
      if (istAbbruch(s.fehler, k)) return;
      // Die neueste Eingabe lässt sich nicht ausführen: keine Vorschau eines früheren Durchmessers stehen lassen
      vorschauKoerper.value = null;
      grundZeigen(grundVon(s.fehler));
      return;
    }
    vorschauKoerper.value = s.ergebnis?.koerper ?? null;
    grundZeigen(null);
  };
  k.amEnde(() => {
    grundZeigen(null);
    v.verwerfen();
    vorschauKoerper.value = null;
    vorschauErsetzt.value = null;
    vorschauMatrix.value = null;
    hilfslinien.value = [];
  });

  // Gleicher Ort und Durchmesser → derselbe Plan (die Vorschau dazu bleibt gültig)
  const mitDurchmesser = (p: Geprueft, x: number): Geprueft | { grund: string } => (p.d === x ? p : pruefen({ ziel: p.ziel, daten: p.daten, ort: p.ort, d: x }));

  let linien: Vec3[][] = [];
  let gezeigtAuf: string | null = null; // Teil, zu dem die Vorschau gehört
  // Vorschau und Hilfslinien des gesetzten Lochs wegnehmen (die Eingabe passt nicht dazu); spätere Rechnungen
  // der Vorschau werden verworfen
  const wegnehmen = () => {
    v.verwerfen();
    vorschauKoerper.value = null;
    linien = [];
    hilfslinien.value = [];
  };
  const zeigen = (p: Geprueft) => {
    grundZeigen(null);
    // Anderes Teil: die Vorschau des alten gehört nicht an die Platzierung des neuen – weg damit, auch wenn die neue
    // Rechnung scheitert (dann bleibt keine falsche Vorschau stehen)
    if (gezeigtAuf !== p.ziel.id) {
      v.verwerfen();
      vorschauKoerper.value = null;
      gezeigtAuf = p.ziel.id;
    }
    vorschauMatrix.value = p.ziel.platzierung; // lokal gerechnet → wie der Körper platzieren
    v.setze(p);
    const w = p.ort.welt;
    linien = [ring(w, p.d / 2), ring(w, p.d / 2, p.T), [lochPunkt(w, 0, 0, -VOR_DER_FLAECHE), lochPunkt(w, 0, 0, p.T)]];
    hilfslinien.value = linien;
  };

  for (;;) {
    const p = plan;
    const frage: Omit<Anforderung, "beantworten"> = {
      hinweis: p ? HINWEIS_DURCHMESSER : HINWEIS_STELLE,
      punkt: true,
      fang: ["Zentrum"], // sprache: fest
      felder: [{ id: "durchmesser", name: tr("Durchmesser"), einheit: "mm", wert: d, min: D_MIN, max: D_MAX, schritt: 0.5 }],
      fertigErlaubt: p !== null,
      schritt: { nummer: p ? 2 : 1, von: 2 },
      okText: tr("Loch bohren"),
      ...(p?.tropfen && { info: TROPFEN_SATZ }),
      // Ein Kreis in der Größe des Lochs folgt dem Zeiger über den Flächen
      beiBewegung: (q: Punkt) => {
        if (!q.normale || !q.objekt) return void (hilfslinien.value = linien);
        const x = typeof feld === "number" && feld > 0 && feld <= D_MAX ? feld : d;
        hilfslinien.value = [...linien, ring(lochSystem(q.p, q.normale), x / 2)];
      },
      // Getippter Durchmesser gleich in der Vorschau; leer → wieder der gesetzte. Geht die Eingabe nicht (keine Zahl,
      // zu klein, zu groß, größer als das Teil), verschwindet die Vorschau und der Grund steht sofort da.
      beiEingabe: (w) => {
        feld = w[0];
        const x = w[0] === null || w[0] === undefined ? null : durchmesserAus(w[0]);
        if (typeof x === "object" && x !== null) {
          if (p) wegnehmen();
          grundZeigen(x.grund);
          return;
        }
        if (!p) return void grundZeigen(null);
        const q = x === null ? p : mitDurchmesser(p, x);
        if ("grund" in q) {
          wegnehmen();
          grundZeigen(q.grund);
        } else zeigen(q);
      },
    };
    const a: Antwort = await k.frage(frage);

    if (a.art === "punkt") {
      const getroffen = a.punkt.objekt !== undefined ? k.zustand().szene.objekte.get(a.punkt.objekt) : undefined;
      if (getroffen?.art === "netz") {
        k.ablehnen(STL_TEIL);
        continue;
      }
      // Kein Ziel vorgeben: ein neuer Klick ersetzt den Ort, auch auf einem anderen Teil
      const r = await ortAusPunkt(k, cache, a.punkt);
      if ("grund" in r) {
        k.ablehnen(r.grund);
        continue;
      }
      const getippt = typeof feld === "number" ? durchmesserAus(feld) : null;
      const x = typeof getippt === "number" ? getippt : d;
      const q = pruefen({ ziel: r.ziel, daten: await cache.holen(r.ziel.handle), ort: r.ort, d: x });
      if ("grund" in q) {
        k.ablehnen(q.grund);
        continue;
      }
      [plan, d, feld] = [q, x, undefined];
      zeigen(q);
      continue;
    }

    let bereit: Geprueft | null = null;
    if (a.art === "werte" || (a.art === "feld" && a.feld === "durchmesser")) {
      const x = durchmesserAus(a.art === "werte" ? a.werte[0] : a.wert);
      if (typeof x !== "number") {
        k.ablehnen(x.grund);
        continue;
      }
      if (!p) {
        [d, feld] = [x, undefined]; // ohne Stelle nur merken
        continue;
      }
      const q = mitDurchmesser(p, x);
      if ("grund" in q) {
        k.ablehnen(q.grund);
        continue;
      }
      [plan, d, feld] = [q, x, undefined];
      bereit = q;
    } else if (a.art === "fertig") {
      if (!p) {
        k.ablehnen(ERST_STELLE);
        continue;
      }
      bereit = p;
    } else {
      k.ablehnen(tr("Diese Eingabe passt hier nicht"));
      continue;
    }

    // Bohren: die passende Vorschau übernehmen, sonst neu rechnen
    let e: KoerperErgebnis;
    try {
      await v.untaetig();
      e = v.passtZu(bereit) ? v.uebernehmen()! : await lochRechnen(k, wb, bereit);
    } catch (f) {
      if (istAbbruch(f, k)) throw f;
      k.ablehnen(grundVon(f));
      continue;
    }
    const z = k.zustand();
    const alt = z.szene.objekte.get(bereit.ziel.id);
    if (alt?.art !== "koerper") throw new BohrFehler(tr("Das Teil ist nicht mehr da"));
    // Flach übernehmen wie die Bohrung: lokal gebohrt, die Platzierung bleibt; Farben und Maße folgen der Historie
    const flach = geometrieErsetzen(z.szene, alt.id, { handle: e.koerper, historien: [e.historie] });
    let szene = flach.szene;
    const neu = szene.objekte.get(alt.id);
    if (neu?.art === "koerper") {
      const fi = await k.kern.anfrage("info", { handle: e.koerper }, { signal: k.signal });
      const vorher = new Set(bereit.daten.info.flaechen.map((f) => f.tag));
      const neuTags = new Set(e.historie.erzeugtAus.map(([tag]) => tag));
      szene = mitObjekt(szene, { ...neu, rollen: lochRollen(alt, neu, fi, vorher, neuTags, bereit) });
    }
    k.daten?.({ loch: { durchmesser: bereit.d, tiefe: bereit.T } });
    uebernehmenMitHinweisen(k, tr`Loch Ø ${zahl(bereit.d)}`, { szene, auswahl: { objekte: [alt.id], teile: [] } }, flach.hinweise);
    return;
  }
}

let angemeldet = false;
export function lochAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(LOCH_ID, loch);
}
