// Profilbau (Plan „Ideen 1–10“ §2.1 G9a): Kontur2D → Kern-Flächen → Körper, nur über vorhandene Anfragen des
// Protokolls v2 – beide Kerne (WASM und fwkern) rechnen also gleich.
// Weg: je Ring eine geschlossene Polylinie auf der Ebene, EIN regionen-Aufruf für alle Ringe, dann genau die
// Regionen wählen, die Material sind, und jede hochziehen.
// Wählen: Der Splitter liefert außer den Teilen auch jede Loch-Scheibe (bzw. Loch minus Inseln), und ein Teil,
// dessen Ringe sich in einem Punkt berühren, zerfällt in mehrere Regionen. Darum entscheidet die Lage: aus den
// Kanten einer Region (`info`) wird ein Punkt sicher in ihrem Inneren bestimmt und gegen die Kontur geprüft –
// in einem Teil = Material dieses Teils, sonst Loch. Fläche je Teil ist die Gegenprobe, keine Wahlregel (eine
// Loch-Scheibe kann so groß sein wie ein anderes Teil).
// Ohne Löcher und mit genau einer Region je Teil ist jede Region Material: dann entfällt `info` ganz. Jedes Teil
// liefert mindestens eine Region, Zerfall und Taschen nur mehr.
// WASM-Speicher (Plan §5.4; Allokator-genau je Lauf, 100 Läufe mit aufraeumen, 19.10.): Quadrat 110 KB,
// Quadrat-Ring 186 KB; 10 Quadrate einzeln 304 KB, vereint 1022 KB; 10 Ringe mit Loch einzeln 975 KB, vereint
// 2351 KB. Teuer ist das Vereinen (EIN Fuse über alle Teile, +0,7 bzw. +1,4 MB), nicht `info` (höchstens ~30 KB je
// Region – BRepCheck einer ebenen Fläche). Vorschauen mit vielen Teilen (TX, F8 ab W3) darum mit
// `vereinen: false` und der G4-Liste (§1.3 Nr. 5); der Standard „vereinen“ ist der Ein-Handle-Behelf bis W2.
// Handles: Der Profilbau gibt nichts frei (kein K0, Plan §1.3 Nr. 15). Jedes neue Handle geht sofort an
// `belegen` (im Befehl: k.belegen); was nicht Ergebnis ist, steht in `zwischen` – für sicherFreigeben (G5)
// oder das Aufräumen der Epoche.

import { type BooleanArt, type Ebene, type Handle, KernFehler, type KernV2, type TagHistorie, type Vec3 } from "../kern2/protokoll.ts";
import { aufEbene, ausEbene, einheit, kreuz, punkt } from "../werkzeuge/mathe.ts";
import { alleRinge, grenzen, type Kontur2D, KonturFehler, normalisieren, type P2, PRAEZISION, type Ring, ringAnzahl, teilFlaeche } from "./kontur2d.ts";

export const BETT: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
const KANDIDATEN = 16; // so viele längste Kanten je Region als Ansatz für den Innenpunkt

export interface ProfilOptionen {
  ebene?: Ebene; // Standard: Bett (z = 0); Kontur-u läuft längs xRichtung, v längs normale × xRichtung
  signal?: AbortSignal;
  belegen?: (h: Handle) => void; // jedes neue Handle sofort melden, auch Zwischenstände
}
export interface FlaechenErgebnis {
  flaechen: Handle[]; // ebene Flächen (je Teil eine, bei Berührpunkten mehrere); nach Teilen geordnet nur, wenn
  //                     gewählt werden musste (Löcher, Berührpunkte)
  zwischen: Handle[]; // Kurven und nicht gewählte Regionen
}
export interface HochziehOptionen extends ProfilOptionen {
  hoehe: number; // mm längs der Ebenennormale, negativ = dagegen
  boolean?: { art: BooleanArt; ziel: Handle }; // EIN Boolean mit allen Teilen als Werkzeugen
  vereinen?: boolean; // ohne boolean: alle Teile zu einem Handle vereinen (Standard), sonst je Teil ein Körper –
  //                     Vorschauen ab W3 mit false (Fuse ist der größte Speicherposten, siehe Kopf)
}
export interface HochziehErgebnis {
  koerper: Handle[]; // mit boolean/vereinen genau einer
  historie: TagHistorie | null; // der letzten Operation (Boolean bzw. Hochziehen bei nur einem Teil)
  zwischen: Handle[]; // Kurven, Regionen, Flächen und vereinte Einzelkörper
}

const fehler = (code: KernFehler["code"], text: string, details?: Record<string, unknown>) => new KernFehler({ code, text, details });

// X-Richtung: x wird ohnehin neu auf die Ebene projiziert (der Kern bekommt sie exakt senkrecht). Abgelehnt wird
// darum nur, was sichtlich nicht in der Ebene liegt (über 0,06°) – über Fern gelesene Ebenen sind auf 6
// Nachkommastellen gerundet (|n·x| bis ~2e-6), Float32-Werte auf ~1e-7.
const EBENE_SCHIEF = 1e-3;

function ebenePruefen(e: Ebene): Ebene {
  const n = einheit(e.normale), x = einheit(e.xRichtung);
  if (!(Math.hypot(...n) > 0.5 && Math.hypot(...x) > 0.5)) throw fehler("ungueltige_eingabe", "Die Ebene braucht Normale und X-Richtung");
  if (!(Math.abs(punkt(n, x)) <= EBENE_SCHIEF)) throw fehler("ungueltige_eingabe", "Die X-Richtung muss in der Ebene liegen");
  if (!e.ursprung.every(Number.isFinite)) throw fehler("ungueltige_eingabe", "Der Ebenen-Ursprung muss endlich sein");
  return { ursprung: e.ursprung, normale: n, xRichtung: einheit(kreuz(kreuz(n, x), n)) };
}

/** Kontur → ebene Kern-Flächen (je Teil eine, bei Berührpunkten auch mehrere; Löcher als innere Ränder). */
export async function konturFlaechen(kern: KernV2, kontur: Kontur2D, o: ProfilOptionen = {}): Promise<FlaechenErgebnis> {
  const ebene = ebenePruefen(o.ebene ?? BETT);
  let teile: Kontur2D;
  try {
    teile = normalisieren(kontur);
  } catch (e) {
    // Schnittstelle: nur KernFehler (Fern meldet sonst „intern“ statt ungueltige_eingabe)
    if (e instanceof KonturFehler) throw fehler("ungueltige_eingabe", e.message);
    throw e;
  }
  if (teile.length === 0) throw fehler("ungueltige_eingabe", "Die Kontur ist leer");
  const { signal } = o;
  const erzeugt: Handle[] = [];
  const neu = (h: Handle) => {
    erzeugt.push(h);
    o.belegen?.(h);
    return h;
  };

  // Die Kurven parallel anfragen (ein Kern arbeitet sie der Reihe nach ab)
  const kurven = await Promise.all(alleRinge(teile).map((ring) => {
    const punkte: Vec3[] = ring.map(([u, v]) => ausEbene(ebene, u, v));
    return kern.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } }, { signal }).then((r) => neu(r.kurve));
  }));
  const { regionen } = await kern.anfrage("regionen", { ebene, kurven }, { signal });
  for (const h of regionen) neu(h);

  const ohneLoecher = ringAnzahl(teile) === teile.length;
  const flaechen = ohneLoecher && regionen.length === teile.length ? regionen : await regionenWaehlen(kern, ebene, teile, regionen, signal);
  const gewaehlt = new Set(flaechen);
  return { flaechen, zwischen: erzeugt.filter((h) => !gewaehlt.has(h)) };
}

type Strecke = [P2, P2];

async function regionenWaehlen(kern: KernV2, ebene: Ebene, teile: Kontur2D, regionen: Handle[], signal?: AbortSignal): Promise<Handle[]> {
  const infos = await Promise.all(regionen.map((h) => kern.anfrage("info", { handle: h }, { signal })));
  // Gerechnet wird relativ zur Ecke der Kontur: weit vom Ursprung wären die Versätze sonst unter der Auflösung
  const [u0, v0] = grenzen(teile)!.min;
  const lokal = (p: Vec3): P2 => {
    const [u, v] = aufEbene(ebene, p);
    return [u - u0, v - v0];
  };
  const ringe = teile.map((t) => [t.aussen, ...t.loecher].map((r) => r.map(([u, v]): P2 => [u - u0, v - v0])));
  const jeTeil: Handle[][] = teile.map(() => []);
  const summe = teile.map(() => 0);
  infos.forEach((info, i) => {
    const kanten: Strecke[] = info.kanten.filter((k) => k.laenge > 0).map((k) => [lokal(k.a), lokal(k.b)]);
    const p = innenpunkt(kanten);
    if (!p) throw fehler("geometrie_fehlgeschlagen", "Für eine Region fand sich kein Punkt im Inneren", { region: regionen[i] });
    const t = ringe.findIndex(([aussen, ...loecher]) => imRing(p, aussen) && !loecher.some((l) => imRing(p, l)));
    if (t < 0) return; // Loch oder Lochrest
    jeTeil[t].push(regionen[i]);
    summe[t] += info.flaeche;
  });
  teile.forEach((teil, t) => {
    if (jeTeil[t].length === 0) throw fehler("geometrie_fehlgeschlagen", `Für Teil ${t + 1} der Kontur fand der Kern keine Region`);
    const soll = teilFlaeche(teil);
    if (Math.abs(summe[t] - soll) > 1e-6 * soll + 1e-6) throw fehler("geometrie_fehlgeschlagen", `Die Regionen von Teil ${t + 1} haben die falsche Fläche`, { ist: summe[t], soll });
  });
  return jeTeil.flat();
}

// Punkt sicher im Inneren einer ebenen Region, gegeben durch ihre Randstrecken (außen und innen): neben der
// Mitte einer langen Kante, um die Hälfte des Abstands zur nächsten anderen Kante versetzt – so kreuzt der
// Versatz keine Kante. Welche Seite innen ist, sagt die Strahlprobe gegen den Rand der Region selbst.
function innenpunkt(kanten: Strecke[]): P2 | null {
  const laenge = (k: Strecke) => Math.hypot(k[1][0] - k[0][0], k[1][1] - k[0][1]);
  const kandidaten = kanten.map((k, i) => [laenge(k), i]).sort((x, y) => y[0] - x[0]).slice(0, KANDIDATEN);
  for (const [l, i] of kandidaten) {
    const [a, b] = kanten[i];
    const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let frei = l / 2;
    kanten.forEach((k, j) => { if (j !== i) frei = Math.min(frei, abstandZurStrecke(m, k[0], k[1])); });
    if (!(frei > 1e-9)) continue;
    const e = frei / 2, n: P2 = [(a[1] - b[1]) / l, (b[0] - a[0]) / l];
    const links: P2 = [m[0] + n[0] * e, m[1] + n[1] * e], rechts: P2 = [m[0] - n[0] * e, m[1] - n[1] * e];
    const li = ungerade(links, kanten), re = ungerade(rechts, kanten);
    if (li === re) continue;
    // Gegenprobe: der Versatz darf nicht im Runden untergegangen sein (Punkt läge sonst auf dem Rand)
    const p = li ? links : rechts;
    if (kanten.every((k) => abstandZurStrecke(p, k[0], k[1]) >= e / 2)) return p;
  }
  return null;
}

// Strahl nach +u: ungerade viele gekreuzte Strecken = innen (halboffen, damit Ecken nicht doppelt zählen)
function ungerade(p: P2, kanten: Strecke[]): boolean {
  let innen = false;
  for (const [a, b] of kanten) {
    if (a[1] > p[1] === b[1] > p[1]) continue;
    if (a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) > p[0]) innen = !innen;
  }
  return innen;
}
const imRing = (p: P2, ring: Ring) => ungerade(p, ring.map((q, i): Strecke => [ring[(i + ring.length - 1) % ring.length], q]));

function abstandZurStrecke(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Kontur auf einer Ebene hochziehen (längs der Ebenennormale), optional mit EINEM Boolean auf ein Ziel. */
export async function konturHochziehen(kern: KernV2, kontur: Kontur2D, o: HochziehOptionen): Promise<HochziehErgebnis> {
  if (!Number.isFinite(o.hoehe) || Math.abs(o.hoehe) < PRAEZISION) throw fehler("ungueltige_eingabe", "Die Höhe darf nicht 0 sein");
  const ebene = ebenePruefen(o.ebene ?? BETT);
  const { signal } = o;
  const { flaechen, zwischen } = await konturFlaechen(kern, kontur, { ...o, ebene });
  const neu = (h: Handle) => {
    o.belegen?.(h);
    return h;
  };
  const gezogen = await Promise.all(flaechen.map((profil) => kern.anfrage("hochziehen", { profil, hoehe: o.hoehe, richtung: ebene.normale }, { signal }).then((r) => ({ ...r, koerper: neu(r.koerper) }))));
  zwischen.push(...flaechen);
  const teile = gezogen.map((g) => g.koerper);
  if (o.boolean) {
    const b = await kern.anfrage("boolean", { art: o.boolean.art, ziel: o.boolean.ziel, werkzeuge: teile }, { signal });
    return { koerper: [neu(b.koerper)], historie: b.historie, zwischen: [...zwischen, ...teile] };
  }
  if (teile.length === 1) return { koerper: teile, historie: gezogen[0].historie, zwischen };
  if (o.vereinen === false) return { koerper: teile, historie: null, zwischen };
  const b = await kern.anfrage("boolean", { art: "vereinen", ziel: teile[0], werkzeuge: teile.slice(1) }, { signal });
  return { koerper: [neu(b.koerper)], historie: b.historie, zwischen: [...zwischen, ...teile] };
}
