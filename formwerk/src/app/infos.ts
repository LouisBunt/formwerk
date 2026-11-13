// Kern-Info je Handle: Shapes sind unveränderlich und Handle-Nummern kommen nie zweimal vor – die Info je Handle gilt
// für immer. Ein Zwischenspeicher für Fern (objekt.info, teile.suchen), Import, Fang (exakte Kanten, F11 A1) und
// Konstruktionsebenen (F11 A2: Ableiten ohne Kern, sobald die Info einmal da ist – infoFertig).
//
// 1.1 Baugruppen: der Speicher ist nach Größe begrenzt (Flächen + Kanten je Info, INFO_BUDGET), nicht mehr nach
// Anzahl – bei 256 Einträgen fragte eine Szene mit 2 500 Körpern dieselben Infos im Kreis neu (Hinweise, Fang, Fern).
// Dazu ein eigener, kleiner Speicher der lokalen Hüllquader je Handle (lokaleHuelle): ihn füllen jede Info und jedes
// gezeichnete Netz (bindung2.ts); Vorfilter wie ebeneAmPunkt fragen erst ihn und holen die volle Info nur für
// Kandidaten, deren Hülle den Punkt enthält.
//
// Schluss-Review 1.1: Anzeigen, die viele Infos zugleich brauchen, dürfen nicht im Kreis fragen. Sonst verdrängte bei
// zwei großen Körpern (je mehr als das halbe Budget) die zweite Info die erste, die Anzeige holte sie neu – der Kern
// rechnete ohne Ende, Panel und Maße blieben bei „…“. Darum: Halter (infosHalten, infoLeser) für Anzeigen, die volle
// Infos brauchen (Panel Messen, Körpermaße, Flächenart der Auswahl, Ebenen-Bezüge); die Gültigkeit je Handle
// (infoGueltig, Hinweise für alle Körper) und die lokalen Hüllen (Maß-Etiketten) bleiben in eigenen, kleinen Speichern.

import type { Handle, Info, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { infoSofortSetzen } from "../werkzeuge/punktanker.ts";
import { k } from "./zustand.ts";

// Summe aus Flächen + Kanten + 1 je Info (≈ 300 Byte je Eintrag im JS-Speicher → höchstens ≈ 150 MB, dazu, was
// Anzeigen gerade halten)
export const INFO_BUDGET = 500_000;
const infos = new Map<Handle, Promise<Info>>(); // Einfügereihenfolge = Alter (zuletzt benutzt am Ende)
const fertig = new Map<Handle, Info>();
const gewichte = new Map<Handle, number>();
let belegt = 0;
const gewicht = (i: Info) => 1 + i.flaechen.length + i.kanten.length;

// ── Halten ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Ein Halter (Komponente, Modul – ein beliebiges Objekt als Schlüssel) nennt die Handles, deren Infos er gerade zeigt;
// gehaltene Infos verdrängt der Speicher nicht, auch über INFO_BUDGET hinaus. Jeder Aufruf ersetzt die Handles des
// Halters, leer = los (beim Aushängen einer Komponente).
const gehalten = new Map<object, ReadonlySet<Handle>>();
export function infosHalten(halter: object, handles: Iterable<Handle>): void {
  const s = new Set(handles);
  if (s.size) gehalten.set(halter, s);
  else gehalten.delete(halter);
}
function istGehalten(h: Handle): boolean {
  for (const s of gehalten.values()) if (s.has(h)) return true;
  return false;
}

// Für eine Render-Schleife, die mehrere Infos zugleich braucht (Panel Messen, Körpermaße): liest Infos, holt fehlende
// (nach dem Eintreffen `nachladen`) und hält genau das, was dieser Durchlauf gelesen hat – schon während des Durchlaufs,
// damit eine eintreffende Info keine gerade gelesene verdrängt. Zu Beginn jedes Durchlaufs neu anlegen (auch wenn er
// nichts liest: dann lässt der Halter los).
export function infoLeser(halter: object, nachladen: () => void): (h: Handle) => Info | undefined {
  const hs = new Set<Handle>();
  gehalten.set(halter, hs);
  return (h) => {
    hs.add(h);
    const i = fertig.get(h);
    if (!i) void infoVon(h).then(nachladen, () => {});
    return i;
  };
}

// `neu`: die gerade eingetroffene Info bleibt (sonst flöge sie, wenn alles andere gehalten ist, selbst gleich wieder raus)
function verdraengen(neu?: Handle) {
  if (belegt <= INFO_BUDGET) return;
  for (const alt of infos.keys()) {
    if (belegt <= INFO_BUDGET || infos.size <= 1) break;
    if (alt === neu || istGehalten(alt)) continue;
    infos.delete(alt);
    fertig.delete(alt);
    belegt -= gewichte.get(alt) ?? 1;
    gewichte.delete(alt);
  }
}

// Gültigkeit je Handle (BRepCheck): die Hinweise fragen sie für jeden Körper der Szene – klein und länger gemerkt als
// die volle Info, sonst fragten große Szenen alle Infos im Kreis (Geführt, Werkbank)
const GUELTIG_MAX = 200_000;
const gueltigkeit = new Map<Handle, boolean>();
function gueltigMerken(h: Handle, i: Info) {
  if (gueltigkeit.has(h)) return;
  if (gueltigkeit.size >= GUELTIG_MAX) gueltigkeit.delete(gueltigkeit.keys().next().value!);
  gueltigkeit.set(h, i.gueltig);
}
export const infoGueltig = (h: Handle): boolean | undefined => gueltigkeit.get(h);

// Schon gerechnete Info übernehmen (1.1: „In Körper umwandeln“ fragt sie zum Prüfen ohnehin ab – bei 50 000 Flächen
// spart das den zweiten Lauf im Kern). Zählt wie eine geholte Info: Gewicht im Budget, Hülle im Hüllen-Speicher.
export function infoMerken(h: Handle, i: Info) {
  huelleMelden(h, i);
  gueltigMerken(h, i);
  if (infos.has(h)) return;
  infos.set(h, Promise.resolve(i));
  fertig.set(h, i);
  const g = gewicht(i);
  gewichte.set(h, g);
  belegt += g;
  verdraengen(h);
}

export function infoVon(h: Handle): Promise<Info> {
  let p = infos.get(h);
  if (p) {
    // zuletzt benutzt ans Ende – die häufig gebrauchten bleiben
    infos.delete(h);
    infos.set(h, p);
    return p;
  }
  const neu = k().anfrage("info", { handle: h });
  p = neu;
  infos.set(h, neu);
  gewichte.set(h, 1);
  belegt += 1;
  neu.then(
    (i) => {
      huelleMelden(h, i);
      gueltigMerken(h, i);
      if (infos.get(h) !== neu) return;
      fertig.set(h, i);
      const g = gewicht(i);
      belegt += g - (gewichte.get(h) ?? 1);
      gewichte.set(h, g);
      verdraengen(h);
    },
    () => {
      if (infos.get(h) !== neu) return;
      infos.delete(h);
      belegt -= gewichte.get(h) ?? 1;
      gewichte.delete(h);
    },
  );
  verdraengen();
  return p;
}

// Schon da? (synchron, z. B. im Nachführen der Ebenen beim Übernehmen eines Schritts)
export const infoFertig = (h: Handle): Info | undefined => fertig.get(h);
// Punktmaße merken sich beim Nachführen die letzte Lage (werkzeuge/punktanker.ts)
infoSofortSetzen(infoFertig);

// ── Lokale Hüllquader je Handle (1.1) ───────────────────────────────────────────────────────────────────────────
// `toleranz`: wie weit die echte Form höchstens über die Hülle hinausgeht (aus einem Netz: die Sehnentoleranz, aus der
// Info: 0). Klein und fast ohne Kosten – darum großzügig begrenzt.
export interface LokaleHuelle {
  min: Vec3;
  max: Vec3;
  toleranz: number;
}
const HUELLEN_MAX = 200_000;
const lokale = new Map<Handle, LokaleHuelle>();

// Eine Hülle melden: aus der Info (genau) oder aus einem gezeichneten Netz (bis auf seine Toleranz). Eine genaue Hülle
// wird nie durch eine ungenauere ersetzt.
export function huelleMelden(h: Handle, b: { min: Vec3; max: Vec3; toleranz?: number }) {
  if (!b.min.every(Number.isFinite) || !b.max.every(Number.isFinite)) return;
  const alt = lokale.get(h);
  const toleranz = b.toleranz ?? 0;
  if (alt && alt.toleranz <= toleranz) return;
  if (!alt && lokale.size >= HUELLEN_MAX) lokale.delete(lokale.keys().next().value!);
  lokale.set(h, { min: [...b.min] as Vec3, max: [...b.max] as Vec3, toleranz });
}

// Hülle aus Netzpunkten (xyz…) – die Ansicht meldet so jedes gezeichnete Netz
export function punktHuelle(positionen: ArrayLike<number>): { min: Vec3; max: Vec3 } | null {
  if (positionen.length < 3) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positionen.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const v = positionen[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  return { min, max };
}

export const lokaleHuelleFertig = (h: Handle): LokaleHuelle | undefined => lokale.get(h);

// Hülle, notfalls über die (dann gemerkte) Info
export async function lokaleHuelleVon(h: Handle): Promise<LokaleHuelle> {
  const da = lokale.get(h);
  if (da) return da;
  const i = await infoVon(h);
  return lokale.get(h) ?? { min: i.min, max: i.max, toleranz: 0 };
}

// Lokale Hülle aus dem Anzeige-Netz der Ansicht, ohne Kern-Aufruf (Breitphase der Kollisionsprüfung): Eckpunkte um die
// Sehnentoleranz erweitert – die Fläche weicht höchstens so weit vom Netz ab, die Hülle ist also nie zu klein. Die
// Ansicht meldet ihre fertigen Netze an (bindung2.ts); ohne Ansicht (Tests, Fern ohne Fenster) gibt es keine.
type AnzeigeNetz = { positionen: ArrayLike<number>; toleranz: number };
let anzeigeNetzVon: (h: Handle) => AnzeigeNetz | undefined = () => undefined;
export const anzeigeNetzQuelleSetzen = (f: (h: Handle) => AnzeigeNetz | undefined): void => void (anzeigeNetzVon = f);
export function anzeigeHuelle(h: Handle): { min: Vec3; max: Vec3 } | undefined {
  const n = anzeigeNetzVon(h);
  const P = n?.positionen;
  if (!n || !P || P.length < 3 || !(n.toleranz >= 0)) return undefined;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < P.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = P[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  return { min: [min[0] - n.toleranz, min[1] - n.toleranz, min[2] - n.toleranz], max: [max[0] + n.toleranz, max[1] + n.toleranz, max[2] + n.toleranz] };
}

// Welt-Hülle eines gedrehten Körpers (F13 A5, Maß-Etiketten): die Ecken der lokalen Hülle zu drehen überschätzt runde
// Körper – eingebacken gemessen, das eingebackene Shape gleich wieder frei. Je Handle und Platzierung zwischengespeichert,
// zuletzt benutzt am Ende (weltHuelleFertig rückt nach hinten). Schluss-Review 1.1: 256 Einträge waren zu wenig – eine
// Auswahl von 300 gedrehten Teilen verdrängte sich selbst im Kreis; die Etiketten fragen jetzt nur die Teile am Rand der
// gemeinsamen Hülle (app/ui/masshuelle.ts) und höchstens die Hälfte dieses Speichers.
export const WELTHUELLEN_MAX = 4096;
const huellen = new Map<string, Promise<{ min: Vec3; max: Vec3 }>>();
const huellenFertig = new Map<string, { min: Vec3; max: Vec3 }>();
const huellenSchluessel = (h: Handle, m: Matrix4) => `${h}|${m.join(",")}`;
export function weltHuelleVon(h: Handle, m: Matrix4): Promise<{ min: Vec3; max: Vec3 }> {
  const s = huellenSchluessel(h, m);
  let p = huellen.get(s);
  if (!p) {
    const neu = (async () => {
      const b = (await k().anfrage("einbacken", { handle: h, matrix: m })).handle;
      try {
        const i = await k().anfrage("info", { handle: b });
        return { min: i.min, max: i.max };
      } finally {
        void k().anfrage("freigeben", { handles: [b] }).catch(() => {});
      }
    })();
    p = neu;
    huellen.set(s, neu);
    neu.then(
      (x) => huellen.get(s) === neu && huellenFertig.set(s, x),
      () => huellen.get(s) === neu && huellen.delete(s),
    );
    if (huellen.size > WELTHUELLEN_MAX) {
      const alt = huellen.keys().next().value!;
      huellen.delete(alt);
      huellenFertig.delete(alt);
    }
  }
  return p;
}
export function weltHuelleFertig(h: Handle, m: Matrix4): { min: Vec3; max: Vec3 } | undefined {
  const s = huellenSchluessel(h, m);
  const x = huellenFertig.get(s);
  const p = x && huellen.get(s);
  if (p) {
    huellen.delete(s);
    huellen.set(s, p);
  }
  return x;
}

// Liegt einer der Weltpunkte weiter als `rand` (mm) außerhalb der Welt-Hülle (Ecken der lokalen Hülle durch die
// Platzierung – für gedrehte Körper zu groß, als Vorfilter also sicher)? Dann kann der Körper ihn nicht tragen.
export function ausserhalbWelt(b: { min: Vec3; max: Vec3; toleranz?: number }, m: Matrix4, punkte: readonly Vec3[], rand: number): boolean {
  const s = Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]));
  const r = rand + (b.toleranz ?? 0) * s;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.min[0], b.max[0]])
    for (const y of [b.min[1], b.max[1]])
      for (const z of [b.min[2], b.max[2]])
        for (let a = 0; a < 3; a++) {
          const w = m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a];
          if (w < min[a]) min[a] = w;
          if (w > max[a]) max[a] = w;
        }
  return punkte.some((p) => p.some((v, a) => v < min[a] - r || v > max[a] + r));
}

// Tests: alle Zwischenspeicher leeren (wie nach einem Neustart ohne Ansicht)
export function infosVergessen() {
  infos.clear();
  fertig.clear();
  gewichte.clear();
  belegt = 0;
  lokale.clear();
  gueltigkeit.clear();
  gehalten.clear();
  huellen.clear();
  huellenFertig.clear();
}
export const infoBelegt = () => ({ eintraege: infos.size, gewicht: belegt, huellen: lokale.size, welthuellen: huellen.size, halter: gehalten.size });
