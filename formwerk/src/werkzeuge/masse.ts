// Maße am Objekt: Breite (X), Tiefe (Y) und Höhe (Z) der Welt-Hülle eines Objekts ändern. Die Etiketten
// zeichnet app/ui/Masse.tsx; ein Klick aufs Etikett startet den Befehl `bearbeiten.mass` mit {id, achse, wert, anker}.
// Per Fern: Objekt wählen, Antworten „breite=60“, „tiefe=…“, „hoehe=…“, optional „anker=mitte|min|max“, dann „fertig“.
//
// Anker: Breite und Tiefe wachsen symmetrisch um die Mitte; „min“ (Alt am Etikett) lässt die Seite mit
// dem kleineren Weltwert stehen (links bzw. vorn), „max“ die andere. Die Höhe wächst nach oben (Unterseite bleibt).
//
// Was ein neues Maß tut (erste passende Regel):
//   1. Erzeuger mit Maß-Abbildung (ErzeugerDef.masse) und achsparalleler Platzierung: Parameter += Δ·faktor (bei
//      `schritt` gerundet), neu rechnen (Satz-Partner rechnen mit), danach so verschieben, dass der Anker bleibt.
//      Parametrisch bleibt es.
//   2. Ebene Hüllwände (ebene Flächen mit Normale ±Achse an der Hüllseite): flaechenVersetzen – Mitte → beide Seiten
//      je Δ/2, sonst nur die Gegenseite des Ankers um Δ; fehlt eine Seite, nimmt die andere das volle Δ. Flach.
//   3. Sonst gleichmäßig skalieren mit f = neu/alt um den Anker (Hinweis „keine ebene Wand – skaliert gleichmäßig
//      ×1,25“). Netzkörper nehmen immer diese Regel.
// Ein Schritt „Breite 40 → 60 mm“. Neues Maß ≤ 0 → abgelehnt.

import { befehl, ausfuehrungSetzen } from "../befehle/register.ts";
import type { InfoZeile, Kontext } from "../befehle/rahmen.ts";
import { meldung } from "../befehle/rahmen.ts";
import { bearbeitbar, erzeugerDef } from "../erzeuger/registry.ts";
import type { MassAbbildung, Parameter } from "../erzeuger/typen.ts";
import type { Info, Matrix4, Tag, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { anwenden, laenge, matMal, richtungAnwenden, skalierung, verschiebung } from "./mathe.ts";
import { geometrieErsetzen } from "./merkmale.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const MASS_ID = "bearbeiten.mass";
export type MassAchse = "x" | "y" | "z";
export type Anker = "mitte" | "min" | "max";
export const ACHSEN: readonly MassAchse[] = ["x", "y", "z"];
export const MASS_NAMEN: Readonly<Record<MassAchse, string>> = { x: tr("Breite"), y: tr("Tiefe"), z: tr("Höhe") };
// Werkstatt, Werkbank und Klassisch behalten ihre Fachwörter, „Geführt“ sagt es in Alltagssprache. Der Werkstatt-Text
// steht hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  regel: tr("parametrisch (Erzeuger)"),
  nurKoerper: tr("Maße gibt es für Körper und Netzkörper"),
  skaliert: (f: string) => tr`Netzkörper skaliert gleichmäßig ×${f}`,
  genauEins: tr("Genau ein Objekt wählen (Körper oder Netzkörper)"),
  netzRegel: tr("Netzkörper: gleichmäßig skalieren"),
} as const;
// Regel der Infozeile, wenn das Teil seine Maße kennt und sie selbst ändert
export const erzeugerRegel = () => (inGefuehrt() ? tr("Maße des Teils ändern") : WERKSTATT_TEXTE.regel);
const FELD: Readonly<Record<MassAchse, string>> = { x: "breite", y: "tiefe", z: "hoehe" };
const INDEX: Readonly<Record<MassAchse, 0 | 1 | 2>> = { x: 0, y: 1, z: 2 };
export const standardAnker = (a: MassAchse): Anker => (a === "z" ? "min" : "mitte");
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
export const mmText = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });

export interface Huelle {
  min: Vec3;
  max: Vec3;
}

// ── Reine Helfer (masse-test.ts) ─────────────────────────────────────────────────────────────────────────────

// Welt-Hülle aus der lokalen Hülle: die acht Ecken unter der Platzierung – exakt nur, wenn die Platzierung die Achsen
// auf Achsen abbildet (eckenTreu); eine gedrehte Kugel (r 10, 45° um Z) wäre sonst 28,28 statt 20 breit
export function weltHuelle(h: Huelle, m: Matrix4): Huelle {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < 8; e++) {
    const p = anwenden(m, [e & 1 ? h.max[0] : h.min[0], e & 2 ? h.max[1] : h.min[1], e & 4 ? h.max[2] : h.min[2]]);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  return { min, max };
}
export const groesse = (h: Huelle, a: MassAchse) => h.max[INDEX[a]] - h.min[INDEX[a]];
// Jede Spalte der Rotation hat genau einen Eintrag ≠ 0 (Achsen-Permutation, auch gespiegelt oder ungleich skaliert):
// dann sind die Ecken der lokalen Hülle die Welt-Hülle
export const eckenTreu = (m: Matrix4): boolean =>
  [0, 4, 8].every((c) => {
    const s = Math.hypot(m[c], m[c + 1], m[c + 2]);
    return s > 0 && [m[c], m[c + 1], m[c + 2]].filter((v) => Math.abs(v) > 1e-12 * s).length === 1;
  });

// Gemeinsame Hülle vieler Teile (Etiketten einer Mehrfachauswahl): je Teil ist die genaue
// Welt-Hülle bekannt (`exakt`) oder nur eine Obergrenze, die sie sicher umschließt (`ueber`: die Ecken der lokalen Hülle
// durch die Platzierung – für gedrehte runde Teile zu groß, für Quader genau). Genau braucht es nur die Teile, deren
// Obergrenze an einer Seite (±X, ±Y, ±Z) über das schon genau Bekannte hinausragt – je Seite zuerst die am weitesten
// ragenden (`jeSeite`, solange noch nichts genau ist: eins). Ergebnis: die genaue gemeinsame Hülle, oder die Teile
// (Indizes), deren genaue Hülle als Nächstes gebraucht wird – Teile ohne jede Hülle zuerst. 300 gedrehte Quader brauchen
// so 6 genaue Hüllen statt 300.
export interface HuellTeil {
  exakt?: Huelle;
  ueber?: Huelle;
}
export const HUELLE_JE_SEITE = 8;
export function gemeinsameHuelle(teile: readonly HuellTeil[], jeSeite = HUELLE_JE_SEITE): { huelle: Huelle } | { fehlt: number[] } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const fehlt = new Set<number>();
  teile.forEach((t, i) => {
    if (t.exakt)
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], t.exakt.min[a]);
        max[a] = Math.max(max[a], t.exakt.max[a]);
      }
    else if (!t.ueber) fehlt.add(i);
  });
  if (fehlt.size || !teile.length) return { fehlt: [...fehlt] };
  for (let a = 0; a < 3; a++)
    for (const seite of [-1, 1] as const) {
      const grenze = seite < 0 ? min[a] : max[a];
      const offen = !Number.isFinite(grenze); // noch kein Teil genau
      const eps = offen ? 0 : 1e-9 * Math.max(1, Math.abs(grenze));
      const ragen: [number, number][] = [];
      teile.forEach((t, i) => {
        if (t.exakt || !t.ueber) return;
        const w = seite < 0 ? t.ueber.min[a] : t.ueber.max[a];
        if (seite < 0 ? w < grenze - eps : w > grenze + eps) ragen.push([w, i]);
      });
      ragen.sort((p, q) => seite * (q[0] - p[0]));
      for (const [, i] of ragen.slice(0, offen ? 1 : jeSeite)) fehlt.add(i);
    }
  return fehlt.size ? { fehlt: [...fehlt].sort((x, y) => x - y) } : { huelle: { min, max } };
}

// Achsparallel? Rotation = Achsen-Permutation mit Vorzeichen (± 1e-9), Maßstab s gleich in allen Achsen. Liefert je
// Weltachse die lokale Achse und s – sonst null (dann gilt die Erzeuger-Abbildung nicht)
export function achsTreu(m: Matrix4): { lokal: Record<MassAchse, MassAchse>; s: number } | null {
  const spalten = [0, 1, 2].map((j) => [m[4 * j], m[4 * j + 1], m[4 * j + 2]] as Vec3);
  const s = laenge(spalten[0]);
  if (!(s > 0)) return null;
  const lokal = {} as Record<MassAchse, MassAchse>;
  for (const [j, c] of spalten.entries()) {
    if (Math.abs(laenge(c) - s) > 1e-9 * s) return null;
    const i = c.findIndex((v) => Math.abs(Math.abs(v) - s) <= 1e-9 * s);
    if (i < 0 || c.some((v, k) => k !== i && Math.abs(v) > 1e-9 * s)) return null;
    lokal[ACHSEN[i]] = ACHSEN[j]; // Weltachse i ← lokale Achse j
  }
  return Object.keys(lokal).length === 3 ? { lokal, s } : null;
}

// Regel 1: neue Parameter aus der Abbildung (Δ in lokalen mm); null, wenn diese Achse keine hat
export function erzeugerParameter(masse: Readonly<Partial<Record<MassAchse, MassAbbildung>>> | undefined, p: Readonly<Parameter>, lokal: MassAchse, delta: number): Parameter | null {
  const a = masse?.[lokal];
  if (!a || typeof p[a.param] !== "number") return null;
  const d = a.schritt ? Math.round(delta / a.schritt) * a.schritt : delta;
  return { [a.param]: Math.round(((p[a.param] as number) + d * a.faktor) * 1e9) / 1e9 + 0 };
}

// Regel 2: Versatz je Hüllseite (+ = Material dazu). `seiten`: an welchen Seiten ebene Wände stehen
export function wandVersatz(anker: Anker, delta: number, seiten: { min: boolean; max: boolean }): { min: number; max: number } | null {
  if (!seiten.min && !seiten.max) return null;
  if (anker === "mitte") {
    if (seiten.min && seiten.max) return { min: delta / 2, max: delta / 2 };
    return seiten.min ? { min: delta, max: 0 } : { min: 0, max: delta };
  }
  // Anker min: die Seite mit dem größeren Wert wandert (fehlt sie, die andere); Anker max umgekehrt
  const wandert = anker === "min" ? (seiten.max ? "max" : "min") : seiten.min ? "min" : "max";
  return wandert === "max" ? { min: 0, max: delta } : { min: delta, max: 0 };
}

// Ebene Flächen mit Weltnormale ∓Achse bzw. ±Achse, deren Ebene an der Hüllseite liegt (± 1e-6)
export function wandFlaechen(info: Info, m: Matrix4, achse: MassAchse, h: Huelle): { min: Tag[]; max: Tag[] } {
  const i = INDEX[achse];
  const aus = { min: [] as Tag[], max: [] as Tag[] };
  for (const f of info.flaechen) {
    if (f.typ !== "eben" || !f.ebene) continue;
    const n = richtungAnwenden(m, f.ebene.normale);
    const l = laenge(n);
    const p = anwenden(m, f.mitte);
    if (n[i] / l < -1 + 1e-9 && Math.abs(p[i] - h.min[i]) <= 1e-6) aus.min.push(f.tag);
    else if (n[i] / l > 1 - 1e-9 && Math.abs(p[i] - h.max[i]) <= 1e-6) aus.max.push(f.tag);
  }
  return aus;
}

// Verschiebung, die den Anker einer Achse hält (alte und neue Hülle); andere Achsen: x/y Mitte, z unten
export function ankerVerschiebung(alt: Huelle, neu: Huelle, achse: MassAchse, anker: Anker): Vec3 {
  return ACHSEN.map((a) => {
    const i = INDEX[a];
    const k = a === achse ? anker : standardAnker(a);
    if (k === "min") return alt.min[i] - neu.min[i];
    if (k === "max") return alt.max[i] - neu.max[i];
    return (alt.min[i] + alt.max[i]) / 2 - (neu.min[i] + neu.max[i]) / 2;
  }) as Vec3;
}

// Etiketten-Kanten (Welt): Breite an der kameranahen unteren X-Kante, Tiefe an der kameranahen unteren Y-Kante, Höhe an
// der kameranahen senkrechten Kante
export function etikettenKanten(h: Huelle, kamera: Vec3): Record<MassAchse, [Vec3, Vec3]> {
  const m = [0, 1, 2].map((i) => (h.min[i] + h.max[i]) / 2);
  const nah = (i: number) => (kamera[i] < m[i] ? h.min[i] : h.max[i]);
  const z0 = h.min[2];
  return {
    x: [[h.min[0], nah(1), z0], [h.max[0], nah(1), z0]],
    y: [[nah(0), h.min[1], z0], [nah(0), h.max[1], z0]],
    z: [[nah(0), nah(1), h.min[2]], [nah(0), nah(1), h.max[2]]],
  };
}

// ── Befehl ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface MassParameter {
  id?: string; // fehlt: das allein gewählte Objekt
  achse?: MassAchse;
  wert?: number; // neues Maß in mm (Etikett)
  anker?: Anker;
}

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Netz = Extract<SzObjekt, { art: "netz" }>;

async function huelleVon(k: Kontext, o: Koerper | Netz): Promise<Huelle> {
  if (o.art === "netz") {
    const q = o.netz.positionen;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < q.length; i += 3) {
      const p = anwenden(o.platzierung, [q[i], q[i + 1], q[i + 2]]);
      for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], p[a])), (max[a] = Math.max(max[a], p[a]));
    }
    return { min, max };
  }
  if (eckenTreu(o.platzierung)) return weltHuelle(await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal }), o.platzierung);
  // gedreht: eingebacken messen (wie transform.weltHuelle), das eingebackene Shape gleich wieder frei
  const h = (await k.kern.anfrage("einbacken", { handle: o.handle, matrix: o.platzierung }, { signal: k.signal })).handle;
  k.belegen(h);
  try {
    const i = await k.kern.anfrage("info", { handle: h }, { signal: k.signal });
    return { min: i.min, max: i.max };
  } finally {
    k.freigeben(h);
  }
}

// Ein Maß ändern: neuer Zustand (ohne Übernehmen) und Hinweise
async function massAnwenden(k: Kontext, z: Zustand, id: string, achse: MassAchse, wert: number, anker: Anker): Promise<{ z: Zustand; hinweise: string[]; alt: number } | null> {
  const o = z.szene.objekte.get(id);
  if (o?.art !== "koerper" && o?.art !== "netz") throw fehler(inGefuehrt() ? tr("Maße gibt es für Körper und STL-Teile") : WERKSTATT_TEXTE.nurKoerper);
  if (o.gesperrt) throw fehler(tr`‚${o.name}‘ ist gesperrt`);
  if (!(wert > 0) || !Number.isFinite(wert)) throw fehler(tr`${MASS_NAMEN[achse]} muss größer als 0 sein`);
  const h = await huelleVon(k, o);
  const alt = groesse(h, achse);
  const delta = wert - alt;
  if (Math.abs(delta) < 1e-9) return null;

  // 1. Erzeuger mit Maß-Abbildung
  if (o.art === "koerper" && o.erzeuger && bearbeitbar(o).ok) {
    const def = erzeugerDef(o.erzeuger.art);
    const treu = achsTreu(o.platzierung);
    const lokal = treu?.lokal[achse];
    const neuP = def && treu && lokal ? erzeugerParameter(def.masse, o.erzeuger.parameter, lokal, delta / treu.s) : null;
    const lauf = def ? befehl(def.befehl)?.ausfuehren : undefined;
    if (def && neuP && lauf) {
      let ergebnis: Zustand | null = null;
      const unter: Kontext = {
        ...k,
        parameter: { setzen: { id, parameter: neuP } },
        zustand: () => ergebnis ?? z,
        uebernehmen: (_name, neu) => void (ergebnis = neu),
      };
      await lauf(unter);
      const fertig = ergebnis as Zustand | null;
      if (!fertig) return null;
      // Anker halten: alle geänderten Objekte (Satz-Partner) gleich verschieben
      const neuO = fertig.szene.objekte.get(id) as Koerper | undefined;
      if (!neuO) return { z: fertig, hinweise: [], alt };
      const d = ankerVerschiebung(h, await huelleVon(k, neuO), achse, anker);
      let s = fertig.szene;
      if (laenge(d) > 1e-12)
        for (const [oid, x] of fertig.szene.objekte)
          if (x !== z.szene.objekte.get(oid) && (x.art === "koerper" || x.art === "netz")) s = mitObjekt(s, { ...x, platzierung: matMal(verschiebung(d), x.platzierung) });
      return { z: { ...fertig, szene: s }, hinweise: [], alt };
    }
  }

  // 2. Ebene Hüllwände
  if (o.art === "koerper") {
    const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
    const w = wandFlaechen(info, o.platzierung, achse, h);
    const v = wandVersatz(anker, delta, { min: w.min.length > 0, max: w.max.length > 0 });
    if (v) {
      const s = laenge([o.platzierung[0], o.platzierung[1], o.platzierung[2]]) || 1;
      let handle = o.handle;
      const historien = [];
      for (const [seite, tags] of [["min", w.min], ["max", w.max]] as const) {
        if (!tags.length || Math.abs(v[seite]) < 1e-12) continue;
        const r = await k.kern.anfrage("flaechenVersetzen", { koerper: handle, flaechen: tags, abstand: v[seite] / s }, { signal: k.signal });
        if (handle !== o.handle) k.freigeben(handle);
        k.belegen(r.koerper);
        handle = r.koerper;
        historien.push(r.historie);
      }
      const neu = geometrieErsetzen(z.szene, id, { handle, historien });
      return { z: { ...z, szene: neu.szene }, hinweise: [...(o.erzeuger ? [tr`‚${o.name}‘ ist jetzt flach`] : []), ...neu.hinweise], alt };
    }
  }

  // 3. Gleichmäßig skalieren um den Anker
  const f = wert / alt;
  const um = ACHSEN.map((a) => {
    const j = INDEX[a];
    const kk = a === achse ? anker : standardAnker(a);
    return kk === "min" ? h.min[j] : kk === "max" ? h.max[j] : (h.min[j] + h.max[j]) / 2;
  }) as Vec3;
  const neu = { ...o, platzierung: matMal(skalierung(f, um), o.platzierung) } as SzObjekt;
  const hinweis = o.art === "netz" ? (inGefuehrt() ? tr`STL-Teil skaliert gleichmäßig ×${mmText(f)}` : WERKSTATT_TEXTE.skaliert(mmText(f))) : tr`keine ebene Wand – skaliert gleichmäßig ×${mmText(f)}`;
  return { z: { ...z, szene: mitObjekt(z.szene, neu) }, hinweise: [hinweis], alt };
}

const schrittName = (achse: MassAchse, alt: number, neu: number) => `${MASS_NAMEN[achse]} ${mmText(alt)} → ${mmText(neu)} mm`;

async function mass(k: Kontext) {
  const p = (k.parameter ?? {}) as MassParameter;
  const z0 = k.zustand();
  const ids = p.id ? [p.id] : z0.auswahl.objekte.filter((x) => z0.szene.objekte.has(x));
  if (ids.length !== 1) throw fehler(inGefuehrt() ? tr("Genau ein Objekt wählen (Körper oder STL-Teil)") : WERKSTATT_TEXTE.genauEins);
  const id = ids[0];
  const o = z0.szene.objekte.get(id);
  if (o?.art !== "koerper" && o?.art !== "netz") throw fehler(inGefuehrt() ? tr("Maße gibt es für Körper und STL-Teile") : WERKSTATT_TEXTE.nurKoerper);

  const ausfuehren = async (auftraege: { achse: MassAchse; wert: number; anker: Anker }[]) => {
    let z = k.zustand();
    const namen: string[] = [];
    const hinweise: string[] = [];
    for (const a of auftraege) {
      const r = await massAnwenden(k, z, id, a.achse, a.wert, a.anker);
      if (!r) continue;
      z = r.z;
      namen.push(schrittName(a.achse, r.alt, a.wert));
      hinweise.push(...r.hinweise);
    }
    if (!namen.length) return;
    const vorher = meldung.peek();
    k.uebernehmen(namen.join(" · "), { szene: z.szene, auswahl: { objekte: [id], teile: [] } });
    if (hinweise.length && meldung.peek() === vorher) meldung.value = { text: hinweise.join(" · "), art: "info" };
  };

  // Etikett: sofort
  if (p.achse && typeof p.wert === "number") return ausfuehren([{ achse: p.achse, wert: p.wert, anker: p.anker ?? standardAnker(p.achse) }]);

  // Fragen: Breite, Tiefe, Höhe (aktuelle Werte), Anker; „fertig“ übernimmt alle geänderten in einem Schritt
  const h = await huelleVon(k, o);
  const offen: Partial<Record<MassAchse, number>> = {};
  let anker: Anker | null = p.anker ?? null;
  for (;;) {
    const werte = ACHSEN.map((a) => offen[a] ?? groesse(h, a));
    const info: InfoZeile[] = [{ name: tr("Regel"), wert: o.art === "netz" ? (inGefuehrt() ? tr("STL-Teil: gleichmäßig skalieren") : WERKSTATT_TEXTE.netzRegel) : o.erzeuger && erzeugerDef(o.erzeuger.art)?.masse ? erzeugerRegel() : tr("ebene Wände versetzen, sonst skalieren") }];
    const r = await k.frage({
      hinweis: tr`Maße von ‚${o.name}‘ – Breite ⇥ Tiefe ⇥ Höhe, Enter übernimmt`,
      punkt: false,
      felder: ACHSEN.map((a, j) => ({ id: FELD[a], name: MASS_NAMEN[a], einheit: "mm" as const, wert: Math.round(werte[j] * 1000) / 1000 })),
      fertigErlaubt: true,
      gruppen: [
        {
          id: "anker",
          name: tr("Anker"),
          optionen: [
            { wert: "mitte", name: tr("Mitte"), an: anker === "mitte" || anker === null, hinweis: tr("Breite und Tiefe symmetrisch um die Mitte, Höhe nach oben") },
            { wert: "min", name: tr("Links/vorn/unten"), an: anker === "min", hinweis: tr("Die Seite mit dem kleineren Weltwert bleibt") },
            { wert: "max", name: tr("Rechts/hinten/oben"), an: anker === "max", hinweis: tr("Die Seite mit dem größeren Weltwert bleibt") },
          ],
        },
      ],
      info,
    });
    if (r.art === "wahl" && r.gruppe === "anker") {
      anker = r.wert as Anker;
      continue;
    }
    if (r.art === "feld") {
      const a = ACHSEN.find((x) => FELD[x] === r.feld);
      if (a && typeof r.wert === "number") {
        if (!(r.wert > 0)) {
          k.ablehnen(tr`${MASS_NAMEN[a]} muss größer als 0 sein`);
          continue;
        }
        offen[a] = r.wert;
      }
      continue;
    }
    if (r.art === "werte") {
      r.werte.forEach((v, j) => {
        if (v !== null && v !== undefined && j < 3) offen[ACHSEN[j]] = v;
      });
    }
    if (r.art === "werte" || r.art === "fertig") {
      // „anker=mitte“ gilt für Breite/Tiefe; die Höhe bleibt unten verankert, außer ausdrücklich min/max
      // Die Felder zeigen auf 0,001 gerundet – was dort unverändert steht, gilt als unverändert
      const auftraege = ACHSEN.filter((a) => offen[a] !== undefined && Math.abs(offen[a]! - groesse(h, a)) > 5e-4 + 1e-9).map((a) => ({ achse: a, wert: offen[a]!, anker: anker === null || (anker === "mitte" && a === "z") ? standardAnker(a) : anker }));
      return ausfuehren(auftraege);
    }
  }
}

// Szene-Helfer für die Etiketten (Masse.tsx): ist dieses Objekt parametrisch abgebildet?
export function abbildungVon(s: Szene, id: string): Readonly<Partial<Record<MassAchse, MassAbbildung>>> | null {
  const o = s.objekte.get(id);
  return o?.art === "koerper" && o.erzeuger ? (erzeugerDef(o.erzeuger.art)?.masse ?? null) : null;
}

let angemeldet = false;
export function masseAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(MASS_ID, mass);
}
