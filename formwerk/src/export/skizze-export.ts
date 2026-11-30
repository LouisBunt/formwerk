// Szene → 2D-Elemente für SVG/DXF. Quellen, in dieser Reihenfolge:
//  1. eine (oder mehrere gleich liegende) gewählte ebene Fläche eines Körpers → ihr Rand (außen + Löcher), Sicht von
//     außen auf die Fläche;
//  2. ein gewähltes Ebenen-Objekt → Schnitt der gewählten (sonst aller sichtbaren) Körper/Netzkörper mit der Ebene
//     (analyse/schnitt.ts netzSchnitt);
//  3. Kurven (und Flächen-Objekte: deren Rand) – gewählt, oder bei Umfang „sichtbar“/„alle“ alle Kurven – in ihrer
//     Skizzenebene, sonst von oben (XY).
// Ebenenkoordinaten wie überall: u längs xRichtung, v längs normale × xRichtung (werkzeuge/mathe.ts aufEbene). Der
// Ursprung ist der Fußpunkt des Weltursprungs – eine waagrechte Fläche behält so ihre Welt-X/Y.

import { netzSchnitt } from "../analyse/schnitt.ts";
import { k } from "../app/zustand.ts";
import type { P2 } from "../geometrie/kontur2d.ts";
import type { Ebene, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import type { SzObjekt, Zustand } from "../szene/szene.ts";
import { netzInLage } from "../werkzeuge/export.ts";
import { anwenden, aufEbene, einheit, kreuz, laenge, mal, minus, punkt, richtungAnwenden } from "../werkzeuge/mathe.ts";
import { type Element2D, elementeAus, randSchleifen } from "./skizze.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter (Netz, Skizzenebene), „Geführt“ sagt es in Alltagssprache
// (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese
// Konstante nicht.
const WERKSTATT_TEXTE = {
  offen: (name: string, zuege: string) => tr`Schnitt durch „${name}“ hat ${zuege} (Netz nicht dicht)`,
  schief: tr("Nicht alle Kurven liegen in einer Ebene – senkrecht auf die Skizzenebene projiziert"),
} as const;

export type ExportUmfang = "auswahl" | "sichtbar" | "alle";

export interface SkizzeErgebnis {
  ebene: Ebene;
  elemente: Element2D[];
  quelle: "flaeche" | "schnitt" | "kurven";
  objekte: string[]; // beteiligte Objekte
  hinweise: string[];
}

const PLANAR_TOLERANZ = 1e-3; // mm: so weit darf ein Punkt einer „ebenen“ Fläche bzw. Kurve von der Ebene abweichen
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

/** Ebene durch einen Punkt mit Normale; xRichtung = Welt-X auf die Ebene projiziert (bei Normale ≈ ±X: Welt-Y),
 *  Ursprung = Fußpunkt des Weltursprungs. */
export function ebeneAus(p: Vec3, normale: Vec3): Ebene {
  const n = einheit(normale);
  const achse: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const x = einheit(minus(achse, mal(n, punkt(achse, n))));
  return { ursprung: mal(n, punkt(p, n)), normale: n, xRichtung: x };
}

type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;
const istTeil = (o: SzObjekt | undefined): o is Teil => o?.art === "koerper" || o?.art === "netz";

type Bereich = { tag: number; start: number; anzahl: number };
async function weltNetz(t: Teil, signal?: AbortSignal): Promise<{ positionen: Float64Array; indizes: Uint32Array; flaechen: readonly Bereich[] }> {
  if (t.art === "netz") return { ...netzInLage(t.netz.positionen, t.netz.indizes, t.platzierung), flaechen: [] };
  const n = await k().anfrage("tessellieren", { handle: t.handle, qualitaet: "export" }, { signal });
  return { ...netzInLage(n.positionen, n.indizes, t.platzierung), flaechen: n.flaechen };
}

const projiziert = (e: Ebene, pts: readonly Vec3[]): P2[] => pts.map((p) => aufEbene(e, p));

export async function skizzeErstellen(z: Zustand, o: { umfang?: ExportUmfang; signal?: AbortSignal } = {}): Promise<SkizzeErgebnis> {
  const objekte = z.szene.objekte;
  const umfang = o.umfang ?? (z.auswahl.objekte.length || z.auswahl.teile.length ? "auswahl" : "sichtbar");
  const hinweise: string[] = [];
  const gewaehlt = umfang === "auswahl" ? z.auswahl.objekte.map((id) => objekte.get(id)).filter((x): x is SzObjekt => !!x) : [];

  // 1. Gewählte ebene Fläche(n)
  const flaechen = umfang === "auswahl" ? z.auswahl.teile.filter((t) => t.art === "flaeche") : [];
  if (flaechen.length) {
    let ebene: Ebene | null = null;
    const linien: P2[][] = [];
    const beteiligt = new Set<string>();
    let uebersprungen = 0;
    const netze = new Map<string, Awaited<ReturnType<typeof weltNetz>>>();
    for (const f of flaechen) {
      const t = objekte.get(f.objekt);
      if (!istTeil(t) || t.art !== "koerper") {
        uebersprungen++;
        continue;
      }
      let n = netze.get(t.id);
      if (!n) netze.set(t.id, (n = await weltNetz(t, o.signal)));
      const bereich = n.flaechen.find((x) => x.tag === f.tag);
      if (!bereich) {
        uebersprungen++;
        continue;
      }
      // Ebene der Fläche: Normale aus der Windung (flächengewichtet, außen), Punkt = Schwerpunkt
      const P = n.positionen, I = n.indizes;
      let nx = 0, ny = 0, nz = 0, sx = 0, sy = 0, sz = 0, m = 0, betrag = 0;
      for (let i = bereich.start; i + 2 < bereich.start + bereich.anzahl; i += 3) {
        const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
        const u: Vec3 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v: Vec3 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
        const q = kreuz(u, v);
        (nx += q[0]), (ny += q[1]), (nz += q[2]), (betrag += laenge(q));
        for (const j of [a, b, c]) (sx += P[j]), (sy += P[j + 1]), (sz += P[j + 2]), m++;
      }
      if (!m || !(betrag > 0)) {
        uebersprungen++;
        continue;
      }
      // Gekrümmt (Zylindermantel: die Normalen heben sich auf) oder nur fast eben: Summe < Betragssumme
      const nichtEben = () => fehler(tr`Die gewählte Fläche von „${t.name}“ ist nicht eben – SVG/DXF braucht eine ebene Fläche (oder eine Ebene für einen Schnitt)`);
      if (laenge([nx, ny, nz]) < betrag * (1 - 1e-6)) throw nichtEben();
      const normale = einheit([nx, ny, nz]), mitte: Vec3 = [sx / m, sy / m, sz / m];
      for (let i = bereich.start; i < bereich.start + bereich.anzahl; i++) {
        const j = I[i] * 3;
        if (Math.abs(punkt(minus([P[j], P[j + 1], P[j + 2]], mitte), normale)) > PLANAR_TOLERANZ) throw nichtEben();
      }
      if (!ebene) ebene = ebeneAus(mitte, normale);
      else if (punkt(ebene.normale, normale) < 1 - 1e-6 || Math.abs(punkt(minus(mitte, ebene.ursprung), ebene.normale)) > PLANAR_TOLERANZ) {
        uebersprungen++;
        continue;
      }
      for (const s of randSchleifen(P, I, bereich.start, bereich.anzahl)) linien.push([...projiziert(ebene, s as Vec3[]), aufEbene(ebene, s[0] as Vec3)]);
      beteiligt.add(t.id);
    }
    if (!ebene) throw fehler(tr("Die gewählte Fläche gehört zu keinem Körper – SVG/DXF braucht eine ebene Fläche eines Körpers, Kurven oder eine Ebene"));
    if (uebersprungen) hinweise.push(tr`${uebersprungen === 1 ? tr("Eine gewählte Fläche liegt") : tr`${uebersprungen} gewählte Flächen liegen`} nicht in derselben Ebene – weggelassen`);
    return { ebene, elemente: elementeAus(linien, { kreise: "netz" }), quelle: "flaeche", objekte: [...beteiligt], hinweise };
  }

  // 2. Gewählte Ebene → Schnitt
  const ebenenObjekt = gewaehlt.find((x): x is Extract<SzObjekt, { art: "ebene" }> => x.art === "ebene");
  if (ebenenObjekt) {
    const m = ebenenObjekt.platzierung as Matrix4;
    const roh: Ebene = { ursprung: anwenden(m, ebenenObjekt.ebene.ursprung), normale: einheit(richtungAnwenden(m, ebenenObjekt.ebene.normale)), xRichtung: einheit(richtungAnwenden(m, ebenenObjekt.ebene.xRichtung)) };
    let teile = gewaehlt.filter(istTeil);
    if (!teile.length) teile = [...objekte.values()].filter(istTeil).filter((t) => t.sichtbar);
    if (!teile.length) throw fehler(tr("Kein Körper zum Schneiden – die Ebene schneidet nur sichtbare oder gewählte Körper"));
    const linien: { punkte: P2[]; geschlossen: boolean }[] = [];
    const beteiligt: string[] = [];
    for (const t of teile) {
      const n = await weltNetz(t, o.signal);
      const s = netzSchnitt({ positionen: n.positionen, indizes: n.indizes }, roh);
      if (!s.schleifen.length && !s.offen.length) continue;
      beteiligt.push(t.id);
      for (const l of s.schleifen) linien.push({ punkte: l.punkte, geschlossen: true });
      for (const l of s.offen) linien.push({ punkte: l.punkte, geschlossen: false });
      const zuege = s.offen.length === 1 ? tr("einen offenen Zug") : tr`${s.offen.length} offene Züge`;
      if (s.offen.length) hinweise.push(inGefuehrt() ? tr`Schnitt durch „${t.name}“ hat ${zuege} (STL-Teil nicht dicht)` : WERKSTATT_TEXTE.offen(t.name, zuege));
    }
    if (!linien.length) throw fehler(tr`Die Ebene „${ebenenObjekt.name}“ schneidet keinen der Körper`);
    // netzSchnitt liefert die Schleifen schon geschlossen und im Rahmen der Ebene (rahmenVon: normiert, gleiche Achsen)
    const elemente = elementeAus(linien.map((l) => (l.geschlossen ? [...l.punkte, l.punkte[0]] : l.punkte)), { kreise: "netz" });
    return { ebene: roh, elemente, quelle: "schnitt", objekte: beteiligt, hinweise };
  }

  // 3. Kurven
  let kurven = gewaehlt.filter((x): x is Extract<SzObjekt, { art: "kurve" | "flaeche" }> => x.art === "kurve" || x.art === "flaeche");
  if (umfang !== "auswahl") kurven = [...objekte.values()].filter((x): x is Extract<SzObjekt, { art: "kurve" | "flaeche" }> => (x.art === "kurve" || x.art === "flaeche") && (umfang === "alle" || x.sichtbar));
  if (!kurven.length) throw fehler(tr("Für SVG/DXF Kurven wählen, eine ebene Fläche eines Körpers (Flächenauswahl) oder eine Ebene für einen Schnitt"));
  const polylinien: Vec3[][] = [];
  for (const c of kurven) {
    const n = await k().anfrage("tessellieren", { handle: c.handle, qualitaet: "export" }, { signal: o.signal });
    for (const kante of n.kanten) {
      const pts: Vec3[] = [];
      for (let i = 0; i + 2 < kante.punkte.length; i += 3) pts.push(anwenden(c.platzierung as Matrix4, [kante.punkte[i], kante.punkte[i + 1], kante.punkte[i + 2]]));
      if (pts.length >= 2) polylinien.push(pts);
    }
  }
  if (!polylinien.length) throw fehler(tr("Die gewählten Kurven haben keine Kanten"));
  const mitEbene = kurven.find((c) => c.art === "kurve" && c.ebene) as Extract<SzObjekt, { art: "kurve" }> | undefined;
  const ebene: Ebene = mitEbene?.ebene ? { ...mitEbene.ebene } : ebeneAus(polylinien[0][0], [0, 0, 1]);
  let schief = false;
  for (const l of polylinien) for (const p of l) if (Math.abs(punkt(minus(p, ebene.ursprung), ebene.normale)) > PLANAR_TOLERANZ) schief = true;
  if (schief) hinweise.push(inGefuehrt() ? tr("Nicht alle Kurven liegen in einer Ebene – senkrecht auf die Ebene der Skizze projiziert") : WERKSTATT_TEXTE.schief);
  return { ebene, elemente: elementeAus(polylinien.map((l) => projiziert(ebene, l))), quelle: "kurven", objekte: kurven.map((c) => c.id), hinweise };
}
