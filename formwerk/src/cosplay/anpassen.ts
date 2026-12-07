// Rüstung an die Gliederpuppe anpassen: ein Netz mit Skelett und Hautgewichten (geskinnte FBX, netz/haut.ts) wird über
// die Knochen auf die Maße und die Haltung einer Cosplay-Figur umgerechnet (cosplay/umrechnung.ts).
//
// 1. Gelenke der Quelle: Schlüsselknochen nach Tabelle (knochen-wow.ts) – Schultergelenke, Schlüsselbeine, Kopf,
//    Wurzel, Finger. Abgeleitet aus dem Aufbau: Handgelenk = Elternknochen der Finger, Ellbogen = der Knochen auf dem
//    Weg Schulter → Handgelenk, der von beiden am weitesten weg liegt; je Bein der Weg von der Wurzel zum tiefsten
//    Knochen auf dieser Seite, darauf die zwei längsten aufeinanderfolgenden Stücke = Oberschenkel und Unterschenkel.
// 2. Abschnitte (rumpf, hals, kopf, oberarm-links …) als Knochen von Gelenk zu Gelenk – für Quelle und Figur gleich.
// 3. Jeder Quellknochen gehört zu dem Abschnitt, dessen Startknochen er als Erstes über sich findet (Finger → Hand,
//    alles unter dem Ellbogen → Unterarm …); ohne solchen: Rumpf (gemeldet). Die Gewichte eines Punkts werden je
//    Abschnitt zusammengezählt.
// 4. Querschnitt der Quelle: ein Rüstungsteil zeigt nicht die Körperbreite darunter – darum wird quer gleichmäßig mit
//    dem Verhältnis der Körpergrößen gerechnet (Ziel ÷ Quelle), längs mit den echten Abschnittslängen. Die Körpergröße
//    ist die Länge der Kette Sohle → Knöchel → Knie → Hüfte → Hals → Kopfgelenk (koerperLaenge): unabhängig von der
//    Haltung der Puppe und vom Inhalt des Netzes (Hörner, Kämme). Die Länge des Kopfes der Quelle folgt daraus
//    (Kopf der Figur ÷ Verhältnis) – ein Horn wandert mit, bestimmt aber keine Skalierung.
//    Ausnahme Kopf: umschließen Punkte am Kopf den Quellkopf (ein Helm), wird quer so gerechnet, dass sein Innenumfang
//    auf der Höhe des größten Kopfumfangs bei Heldenhaftigkeit 0 genau Kopfumfang der Figur + Polster ist (HELM_POLSTER_MM).
// 5. Füße: das Fußgelenk sitzt bei Spielfiguren oft viel höher über der Sohle als beim Menschen. Mitskaliert ragten die
//    Stiefel unter den Boden; darum wird unter dem Knöchel senkrecht so gestaucht (oder gestreckt), dass der tiefste
//    Punkt am Fuß auf der Sohle der Figur steht. Nur Punkte, die (auch) am Fuß hängen – Beinschienen bleiben.
// 6. Das Ergebnis trägt wieder eine Haut: Knochen auf ihren neuen Lagen, Gewichte gleich, dazu der Ursprung
//    (netz/haut.ts). Ein zweites Anpassen rechnet vom Ursprung aus – dieselbe Figur ergibt dasselbe Netz.
// Alle Lagen in den Koordinaten der Netzpunkte (die Figur wird dorthin gebracht). Ist dabei gespiegelt (Netzteil oder
// Figur per Spiegeln kopiert), tauschen die Seiten der Figur; mm-Maße (Kopfumfang, Schwellen) gelten im Maßstab der Lage.

import type { Matrix4 } from "../kern2/protokoll.ts";
import { HAUT_JE_PUNKT, type Haut, type Knochen } from "../netz/haut.ts";
import { type Gewicht, knochenSkalierung, lbs, type UmrechnungsSkelett, type Vek } from "./umrechnung.ts";
import { WOW_TABELLEN, type WowRolle, type WowTabelle, wowRolle } from "./knochen-wow.ts";
import { tr } from "../sprache/sprache.ts";

export const SEITEN = ["links", "rechts"] as const;
export type Seite = (typeof SEITEN)[number];
const GLIEDER = ["oberarm", "unterarm", "hand", "oberschenkel", "unterschenkel", "fuss"] as const;
export const ABSCHNITTE = ["rumpf", "hals", "kopf", ...GLIEDER.flatMap((g) => SEITEN.map((s) => `${g}-${s}`))] as const;
export type Abschnitt = (typeof ABSCHNITTE)[number];

export const HELDENHAFTIGKEIT_STANDARD = 0.5;
// Polster im Helm: ein 6-mm-Polsterunterzug (Anthropometrie-Recherche §5: „Dicke t addiert 2π·t zum
// Umfang, 6 mm → ≈ 38 mm“). Dünn genug, dass der Helm nicht wackelt, dick genug für übliche Schaumpolster und etwas
// Spiel beim Aufsetzen; das Maß ist eine Annahme – vor dem Drucken anprobieren.
export const HELM_POLSTER_MM = 6;
export const HELM_LUFT_UMFANG = 2 * Math.PI * HELM_POLSTER_MM;

type V = [number, number, number];
const sub = (a: Vek, b: Vek): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vek, b: Vek): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vek, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vek, b: Vek) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vek) => Math.hypot(a[0], a[1], a[2]);
const dist = (a: Vek, b: Vek) => len(sub(a, b));
const mitte = (a: Vek, b: Vek): V => mul(add(a, b), 0.5);
const norm = (a: Vek): V => {
  const l = len(a);
  return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0];
};
const lage = (m: readonly number[], p: Vek): V => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

export class AnpassenFehler extends Error {}

// Rollen in Alltagssprache (für Meldungen)
const ROLLEN_NAMEN: Readonly<Record<"schulter-links" | "schulter-rechts" | "kopf" | "wurzel", string>> = { "schulter-links": tr("linke Schulter"), "schulter-rechts": tr("rechte Schulter"), kopf: tr("Kopf"), wurzel: tr("Becken") };

/** Gelenke der Quelle (Punktkoordinaten) und je Quellknochen sein Abschnitt. */
export interface QuellGelenke {
  punkte: Record<string, V>; // becken, halsansatz, kopf, kopfOben, schulter-links, ellbogen-links, handgelenk-links, handEnde-links, huefte-…, knie-…, knoechel-…, fussEnde-…
  abschnittJeKnochen: Abschnitt[];
  ohneRolle: number; // Knochen, die mangels Rolle am Rumpf hängen
}

/**
 * Gelenke aus dem Skelett einer Haut (WoW-Schlüsselknochen + Aufbau). `punkte`/`haut`: für die Kopfhöhe (höchster
 * Punkt am Kopf). Fehlt ein nötiger Schlüsselknochen, wirft es AnpassenFehler mit den fehlenden Namen.
 */
export function quellGelenke(haut: Haut, netzPunkte: Float32Array, tabelle: WowTabelle = WOW_TABELLEN["mensch-maennlich"]): QuellGelenke {
  const kn = haut.knochen;
  const pos = kn.map((k): V => [k.bindung[12], k.bindung[13], k.bindung[14]]);
  // Knochen im Ursprung (± 0,001) sind in Exporten unbenutzte Platzhalter: für Spitzen und Beine nicht mitzählen
  const echt = (i: number) => len(pos[i]) > 1e-3;
  const rollen = kn.map((k) => wowRolle(k.name, tabelle));
  const erster = (r: WowRolle) => rollen.indexOf(r);
  const alle = (r: WowRolle) => rollen.flatMap((x, i) => (x === r ? [i] : []));
  const fehlt = (["schulter-links", "schulter-rechts", "kopf"] as const).filter((r) => erster(r) < 0).map((r) => ROLLEN_NAMEN[r]);
  if (erster("wurzel") < 0 && erster("wirbel-unten") < 0) fehlt.push(ROLLEN_NAMEN.wurzel);
  if (fehlt.length) throw new AnpassenFehler(tr`Im Skelett fehlen Knochen für: ${fehlt.join(", ")} – erkannt werden Skelette aus WoW-Exporten (Knochen wie ArmL, ArmR, Head, Root)`);
  const vorfahren = (i: number): number[] => {
    const aus: number[] = [];
    for (let j = kn[i].eltern, n = 0; j >= 0 && n < kn.length; j = kn[j].eltern, n++) aus.push(j);
    return aus;
  };
  const kinder = kn.map(() => [] as number[]);
  kn.forEach((k, i) => k.eltern >= 0 && kinder[k.eltern].push(i));
  const unter = (i: number): Set<number> => {
    const s = new Set<number>([i]);
    const offen = [i];
    while (offen.length) for (const c of kinder[offen.pop()!]) if (!s.has(c)) (s.add(c), offen.push(c));
    return s;
  };
  // Weg von a nach unten zu b (a ist Vorfahre von b), ohne gleiche Lagen hintereinander
  const weg = (a: number, b: number): number[] => {
    const kette = [b, ...vorfahren(b)];
    const bis = kette.indexOf(a);
    const w = (bis >= 0 ? kette.slice(0, bis + 1) : kette).reverse();
    return w.filter((x, i) => i === 0 || dist(pos[x], pos[w[i - 1]]) > 1e-6);
  };
  const p: Record<string, V> = {};
  const start: Map<number, Abschnitt> = new Map();
  const kopf = erster("kopf");
  const wurzel = erster("wurzel") >= 0 ? erster("wurzel") : erster("wirbel-unten");
  const oben = norm(sub(pos[kopf], pos[wurzel]));
  const seitlich = norm(sub(pos[erster("schulter-links")], pos[erster("schulter-rechts")]));
  const hoehe = (x: Vek) => dot(x, oben);
  const armUnter = new Set<number>();
  for (const s of SEITEN) {
    const schulter = erster(`schulter-${s}`);
    const darunter = unter(schulter);
    darunter.forEach((x) => armUnter.add(x));
    const finger = alle(`finger-${s}`).filter((f) => darunter.has(f));
    // Handgelenk: gemeinsamer Elternknochen der Finger (sonst der tiefste Knochen am Arm)
    let hand = finger.length ? kn[finger[0]].eltern : [...darunter].reduce((a, b) => (dist(pos[b], pos[schulter]) > dist(pos[a], pos[schulter]) ? b : a));
    if (hand < 0 || !darunter.has(hand)) hand = schulter;
    const w = weg(schulter, hand);
    const innen = w.slice(1, -1);
    const ell = innen.length ? innen.reduce((a, b) => (Math.min(dist(pos[b], pos[schulter]), dist(pos[b], pos[hand])) > Math.min(dist(pos[a], pos[schulter]), dist(pos[a], pos[hand])) ? b : a)) : -1;
    p[`schulter-${s}`] = pos[schulter];
    p[`handgelenk-${s}`] = pos[hand];
    p[`ellbogen-${s}`] = ell >= 0 ? pos[ell] : mitte(pos[schulter], pos[hand]);
    // Handende: der Fingerknochen am weitesten vom Handgelenk (ohne Finger: eine halbe Unterarmlänge weiter)
    const spitzen = [...unter(hand)].filter((x) => x !== hand && echt(x));
    p[`handEnde-${s}`] = spitzen.length ? pos[spitzen.reduce((a, b) => (dist(pos[b], pos[hand]) > dist(pos[a], pos[hand]) ? b : a))] : add(pos[hand], mul(sub(pos[hand], p[`ellbogen-${s}`]), 0.5));
    start.set(schulter, `oberarm-${s}`);
    if (ell >= 0) start.set(ell, `unterarm-${s}`);
    if (hand !== schulter) start.set(hand, `hand-${s}`);
  }
  // Beine: tiefster Knochen je Seite außerhalb von Armen und Kopf
  const kopfUnter = unter(kopf);
  const koerperHoehe = hoehe(pos[kopf]) - Math.min(...pos.filter((_, i) => echt(i)).map(hoehe));
  for (const [s, vz] of [["links", 1], ["rechts", -1]] as const) {
    const kandidaten = pos.map((_, i) => i).filter((i) => echt(i) && !armUnter.has(i) && !kopfUnter.has(i) && vz * dot(sub(pos[i], pos[wurzel]), seitlich) > 0.02 * koerperHoehe);
    if (!kandidaten.length) throw new AnpassenFehler(s === "links" ? tr("Im Skelett fehlt das linke Bein") : tr("Im Skelett fehlt das rechte Bein"));
    const tief = kandidaten.reduce((a, b) => (hoehe(pos[b]) < hoehe(pos[a]) ? b : a));
    const w = weg(wurzel, tief);
    if (w.length < 3) throw new AnpassenFehler(s === "links" ? tr("Das linke Bein im Skelett hat zu wenige Gelenke") : tr("Das rechte Bein im Skelett hat zu wenige Gelenke"));
    let best = 0;
    for (let i = 1; i + 2 < w.length; i++) if (dist(pos[w[i]], pos[w[i + 1]]) + dist(pos[w[i + 1]], pos[w[i + 2]]) > dist(pos[w[best]], pos[w[best + 1]]) + dist(pos[w[best + 1]], pos[w[best + 2]])) best = i;
    const [h, k, f] = [w[best], w[best + 1], w[best + 2]];
    p[`huefte-${s}`] = pos[h];
    p[`knie-${s}`] = pos[k];
    p[`knoechel-${s}`] = pos[f];
    p[`fussEnde-${s}`] = w.length > best + 3 ? pos[w[w.length - 1]] : add(pos[f], mul(oben, -0.05 * koerperHoehe));
    start.set(h, `oberschenkel-${s}`);
    start.set(k, `unterschenkel-${s}`);
    start.set(f, `fuss-${s}`);
  }
  p.becken = mitte(p["huefte-links"], p["huefte-rechts"]);
  const sl = erster("schluesselbein-links"), sr = erster("schluesselbein-rechts");
  p.halsansatz = sl >= 0 && sr >= 0 ? mitte(pos[sl], pos[sr]) : mitte(p["schulter-links"], p["schulter-rechts"]);
  p.kopf = pos[kopf];
  // Kopfoben: höchster Punkt, der am Kopf hängt; ohne solchen eine Halslänge über dem Kopfknochen
  let kopfOben = -Infinity;
  for (let i = 0; i < netzPunkte.length / 3; i++)
    for (let j = 0; j < HAUT_JE_PUNKT; j++)
      if (haut.gewichte[i * HAUT_JE_PUNKT + j] > 0.5 && kopfUnter.has(haut.indizes[i * HAUT_JE_PUNKT + j])) kopfOben = Math.max(kopfOben, hoehe([netzPunkte[3 * i], netzPunkte[3 * i + 1], netzPunkte[3 * i + 2]]));
  const halsLaenge = Math.max(dist(p.kopf, p.halsansatz), 0.05 * koerperHoehe);
  p.kopfOben = add(p.kopf, mul(oben, Number.isFinite(kopfOben) && kopfOben > hoehe(p.kopf) ? kopfOben - hoehe(p.kopf) : 1.5 * halsLaenge));
  start.set(kopf, "kopf");
  let ohneRolle = 0;
  // Abschnitt = der des nächsten Startknochens auf dem Weg zur Wurzel; gemerkt je Knochen (lange Ketten linear)
  const gefunden: (Abschnitt | null | undefined)[] = new Array(kn.length);
  const abschnittVon = (i: number): Abschnitt | null => {
    const weg: number[] = [];
    let a: Abschnitt | null = null;
    for (let j = i, n = 0; j >= 0 && n <= kn.length; j = kn[j].eltern, n++) {
      if (gefunden[j] !== undefined) {
        a = gefunden[j]!;
        break;
      }
      weg.push(j);
      const s = start.get(j);
      if (s) {
        a = s;
        break;
      }
    }
    for (const j of weg) gefunden[j] ??= start.get(j) ?? a;
    return a;
  };
  const abschnittJeKnochen = kn.map((_, i): Abschnitt => {
    const a = abschnittVon(i);
    if (a) return a;
    if (rollen[i] === null) ohneRolle++;
    return "rumpf";
  });
  return { punkte: p, abschnittJeKnochen, ohneRolle };
}

// Knochen von Gelenk zu Gelenk je Abschnitt
function abschnittEnden(p: Readonly<Record<string, V>>): Record<Abschnitt, [V, V]> {
  const aus = { rumpf: [p.becken, p.halsansatz], hals: [p.halsansatz, p.kopf], kopf: [p.kopf, p.kopfOben] } as Record<Abschnitt, [V, V]>;
  for (const s of SEITEN) {
    aus[`oberarm-${s}`] = [p[`schulter-${s}`], p[`ellbogen-${s}`]];
    aus[`unterarm-${s}`] = [p[`ellbogen-${s}`], p[`handgelenk-${s}`]];
    aus[`hand-${s}`] = [p[`handgelenk-${s}`], p[`handEnde-${s}`]];
    aus[`oberschenkel-${s}`] = [p[`huefte-${s}`], p[`knie-${s}`]];
    aus[`unterschenkel-${s}`] = [p[`knie-${s}`], p[`knoechel-${s}`]];
    aus[`fuss-${s}`] = [p[`knoechel-${s}`], p[`fussEnde-${s}`]];
  }
  return aus;
}

// ── Figur (Plan des Cosplay-Plugins, Erzeuger cosplay--figur) ──
type Schnitt = { breite: number; tiefe: number; umfang?: number; hoehe?: number };
export interface FigurPlan {
  gelenke: Readonly<Record<string, readonly number[]>>;
  laengen: Readonly<Record<string, number>>;
  querschnitte: Readonly<Record<string, readonly Schnitt[]>>;
  masse: Readonly<Record<string, number>>;
  teile: readonly { rolle: string; lage: readonly number[] }[];
  boden?: number; // tiefste Stelle im Plan: die gebaute Figur ist um so viel nach unten geschoben (Z = 0)
  sohlen?: Readonly<Partial<Record<Seite, number>>>; // Unterseite je gebautem Fuß (Z, Planlage)
}

/** Gelenke und Querschnitte der Figur; `m`: Lage der Figur in Netzpunkt-Koordinaten. */
export function figurSkelett(plan: FigurPlan, m: Matrix4): { punkte: Record<string, V>; quer: Record<Abschnitt, Schnitt>; kopf: { umfang: number; anteil: number }; sohlen: Record<Seite, V> } {
  const teil = (rolle: string) => {
    const t = plan.teile.find((x) => x.rolle === rolle);
    if (!t) throw new AnpassenFehler(tr("Die Gliederpuppe ist unvollständig – bitte neu erzeugen"));
    return t.lage;
  };
  const p: Record<string, V> = {};
  const sohlen = {} as Record<Seite, V>;
  // gebaut steht die Figur auf Z = 0 (figurBauen schiebt um die tiefste Stelle): die Plangelenke genauso schieben
  const boden = Number.isFinite(plan.boden) ? plan.boden! : 0;
  const w = (x: Vek): V => lage(m, [x[0], x[1], x[2] - boden]);
  for (const [n, g] of Object.entries(plan.gelenke)) p[n] = w(g as V);
  const l = plan.laengen, ma = plan.masse;
  p.becken = mitte(p["huefte-links"], p["huefte-rechts"]);
  p.halsansatz = w(lage(teil("hals"), [0, 0, 0]));
  p.kopf = w(lage(teil("kopf"), [0, 0, 0]));
  p.kopfOben = w(lage(teil("kopf"), [0, 0, l.kopf]));
  for (const s of SEITEN) {
    p[`handEnde-${s}`] = w(lage(teil(`hand-${s}`), [0, 0, ma.handlaenge]));
    p[`fussEnde-${s}`] = w(lage(teil(`fuss-${s}`), [0, -0.75 * ma.fusslaenge, l.fuss]));
    // Sohle: Unterseite des gebauten Fußes unter dem Knöchel. Die Zehenspitze (fussEnde) liegt nur bei flachem Fuß
    // auf dem Boden – bei gebeugter Pose (gehen, hocke) steht sie darüber oder darunter. Ältere Pläne ohne Sohlen: die Zehenspitze
    const k = plan.gelenke[`knoechel-${s}`];
    const sz = plan.sohlen?.[s];
    sohlen[s] = Number.isFinite(sz) && k ? w([k[0], k[1], sz!]) : p[`fussEnde-${s}`];
  }
  const q = plan.querschnitte;
  // größter Kopfumfang der Figur und seine Höhe als Anteil am Kopf (Kinn → Scheitel)
  const umfangVon = (s: Schnitt) => s.umfang ?? (Math.PI * (s.breite + s.tiefe)) / 2;
  const breitester = q.kopf.reduce((a, b) => (umfangVon(b) > umfangVon(a) ? b : a));
  const kopf = { umfang: umfangVon(breitester), anteil: Math.min(1, Math.max(0, (breitester.hoehe ?? 0.5 * l.kopf) / l.kopf)) };
  const mittel = (s: readonly Schnitt[], i: number) => s[Math.min(i, s.length - 1)];
  const quer = { rumpf: mittel(q.rumpf, 3), hals: mittel(q.hals, 0), kopf: mittel(q.kopf, 1) } as Record<Abschnitt, Schnitt>;
  for (const s of SEITEN) {
    quer[`oberarm-${s}`] = mittel(q.oberarm, 1);
    quer[`unterarm-${s}`] = mittel(q.unterarm, 1);
    quer[`hand-${s}`] = { breite: ma.handlaenge * 0.45, tiefe: ma.handlaenge * 0.22 };
    quer[`oberschenkel-${s}`] = mittel(q.oberschenkel, 1);
    quer[`unterschenkel-${s}`] = mittel(q.unterschenkel, 1);
    quer[`fuss-${s}`] = { breite: ma.fussbreite, tiefe: l.fuss };
  }
  return { punkte: p, quer, kopf, sohlen };
}

/** Höhe eines Skeletts entlang `oben` (Einheitsvektor) über alle Abschnittsenden – hängt von der Haltung ab. */
function ausdehnung(enden: Record<Abschnitt, [V, V]>, oben: V): number {
  const w = Object.values(enden).flatMap(([a, b]) => [dot(a, oben), dot(b, oben)]);
  return Math.max(...w) - Math.min(...w);
}

/**
 * Körpergröße unabhängig von der Haltung: Kette Sohle → Knöchel → Knie → Hüfte (Mittel beider Beine), Becken →
 * Halsansatz → Kopfgelenk. Die Sohlenhöhe ist der Abstand Knöchel → Fußende entlang des Unterschenkels. Ohne das Ende
 * der Kopfachse: das hängt bei der Quelle am Netz (Horn, Kamm) und darf das Verhältnis nicht verschieben.
 */
export function koerperLaenge(p: Readonly<Record<string, V>>): number {
  const bein = (s: Seite) => {
    const kn = p[`knie-${s}`], kz = p[`knoechel-${s}`];
    return dist(p[`huefte-${s}`], kn) + dist(kn, kz) + Math.max(0, dot(sub(p[`fussEnde-${s}`], kz), norm(sub(kz, kn))));
  };
  return (bein("links") + bein("rechts")) / 2 + dist(p.becken, p.halsansatz) + dist(p.halsansatz, p.kopf);
}

// Determinante des 3×3-Teils (spaltenweise 4×4)
const det3 = (m: readonly number[]) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
// Seiten tauschen („-links“ ↔ „-rechts“ in den Namen)
const seitenTauschen = <T>(r: Readonly<Record<string, T>>): Record<string, T> =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k.endsWith("-links") ? `${k.slice(0, -6)}-rechts` : k.endsWith("-rechts") ? `${k.slice(0, -7)}-links` : k, v]));

export interface AnpassenErgebnis {
  positionen: Float32Array;
  haut: Haut; // Knochen auf den neuen Lagen, Gewichte gleich, Ursprung = die Quelle
  hinweise: string[];
  fuesse: Partial<Record<Seite, number>>; // je Seite: um so viele mm angehoben (+) bzw. abgesenkt (−), wo nötig
  // Innenumfang danach; Ziel = Kopfumfang + Polster. `unsicher`: das Teil sieht nach ganzem Körper aus, ob der Kopf darin
  // ein Helm ist, bleibt offen – dann spricht die Meldung neutral vom Kopfbereich. Bloßer Kopf: null (wie der Rest skaliert)
  helm: { umfang: number; ziel: number; kopfumfang: number; unsicher?: boolean } | null;
}

/**
 * Netzpunkte (mit ihrer Haut) auf die Figur umrechnen. `figurLage`: Lage der Figur in Netzpunkt-Koordinaten.
 * Heldenhaftigkeit 0..1 (Standard 0,5). „oben“ ist Z der Figur. Trägt die Haut einen Ursprung (schon einmal
 * angepasst), wird von dort aus gerechnet.
 */
export function anpassenRechnen(positionen: Float32Array, haut: Haut, plan: FigurPlan, figurLage: Matrix4, o: { heldenhaftigkeit?: number; tabelle?: WowTabelle } = {}): AnpassenErgebnis {
  const ur = haut.ursprung && haut.ursprung.positionen.length === positionen.length && haut.ursprung.knochen.length === haut.knochen.length ? haut.ursprung : null;
  const quellPos = ur ? ur.positionen : positionen;
  const quellKnochen = ur ? ur.knochen : haut.knochen;
  const roh = quellGelenke({ ...haut, knochen: quellKnochen }, quellPos, o.tabelle);
  // Maßstab der Lage (Netzeinheiten je mm der Figur) und Spiegelung: ist das Netzteil (oder die Figur) gespiegelt, liegt
  // die Figur in Netzkoordinaten spiegelverkehrt – ihre linke Seite ist dort eine rechte. Mit getauschten Seiten ist
  // sie wieder ein gewöhnlicher Körper, und die Rüstung landet nach der Spiegelung des Netzteils auf der richtigen Seite
  const d = det3(figurLage);
  const massstab = Math.cbrt(Math.abs(d));
  if (!Number.isFinite(massstab) || massstab < 1e-6 || massstab > 1e6) throw new AnpassenFehler(tr("Netzteil oder Gliederpuppe sind auf fast nichts (oder ins Riesige) skaliert – erst die Größe zurücksetzen"));
  // Nur gleichmäßig skaliert (und gedreht) ergibt ein Maßstab Sinn: sonst stimmten Helm-Maß und Sohlenhöhe in mm nicht
  const spalten: V[] = [0, 4, 8].map((i) => [figurLage[i], figurLage[i + 1], figurLage[i + 2]]);
  const GLEICH = 0.005;
  if (spalten.some((c) => Math.abs(len(c) / massstab - 1) > GLEICH) || [[0, 1], [0, 2], [1, 2]].some(([a, b]) => Math.abs(dot(spalten[a], spalten[b])) > GLEICH * massstab * massstab))
    throw new AnpassenFehler(tr("Netzteil oder Gliederpuppe sind ungleichmäßig skaliert oder verzerrt – erst die Größe zurücksetzen, dann anpassen"));
  const spiegel = d < 0;
  const z0 = figurSkelett(plan, figurLage);
  const z = spiegel ? { ...z0, punkte: seitenTauschen(z0.punkte), sohlen: { links: z0.sohlen.rechts, rechts: z0.sohlen.links } } : z0;
  const held = Math.min(1, Math.max(0, o.heldenhaftigkeit ?? HELDENHAFTIGKEIT_STANDARD));
  // Erst die Quelle als Ganzes so drehen, dass „oben“ und „links“ wie bei der Figur zeigen (Modelle aus dem Spiel
  // schauen meist nach +X, die Figur nach −Y); dann rechnet die Umrechnung je Abschnitt nur noch die Haltung um
  const drehung = ausrichtung(roh.punkte, z.punkte);
  const q = { ...roh, punkte: Object.fromEntries(Object.entries(roh.punkte).map(([k, v]) => [k, lage(drehung, v)])) };
  const gedreht = new Float32Array(quellPos.length);
  for (let i = 0; i < quellPos.length; i += 3) gedreht.set(lage(drehung, [quellPos[i], quellPos[i + 1], quellPos[i + 2]]), i);
  // Gewichte je Punkt je Abschnitt zusammengezählt (Summe 1)
  const n = quellPos.length / 3;
  const gewichte: Gewicht[][] = new Array(n);
  let ohne = 0;
  for (let i = 0; i < n; i++) {
    const summe = new Map<string, number>();
    let alle = 0;
    for (let j = 0; j < HAUT_JE_PUNKT; j++) {
      const g = haut.gewichte[i * HAUT_JE_PUNKT + j];
      if (g > 0) {
        const a = q.abschnittJeKnochen[haut.indizes[i * HAUT_JE_PUNKT + j]];
        summe.set(a, (summe.get(a) ?? 0) + g);
        alle += g;
      }
    }
    if (!summe.size) ohne++;
    gewichte[i] = [...summe].map(([knochen, gewicht]) => ({ knochen, gewicht: gewicht / alle }));
  }
  const anteil = (i: number, a: Abschnitt) => gewichte[i].find((g) => g.knochen === a)?.gewicht ?? 0;
  // „oben“ der Figur in Netzpunkt-Koordinaten (Z-Spalte ihrer Lage) – nicht Z des Netzes: liegt oder steht die Figur
  // gedreht, gilt ihre eigene Höhe
  const oben = norm([figurLage[8], figurLage[9], figurLage[10]]);
  // Verhältnis der Körpergrößen aus den Gelenkketten: weder die Haltung der Puppe noch ein Horn am Helm ändert es – so
  // werden alle Teile eines Sets gleich skaliert, einzeln wie zusammen angepasst
  const verhaeltnis = koerperLaenge(z.punkte) / Math.max(koerperLaenge(q.punkte), 1e-9);
  if (!Number.isFinite(verhaeltnis) || verhaeltnis <= 0) throw new AnpassenFehler(tr("Das Skelett ist zu klein oder unvollständig – Gelenke liegen aufeinander"));
  // Kopf der Quelle: so lang wie der der Figur, auf die Quellgröße gerechnet (ab dem Kopfgelenk in Richtung Becken → Kopf).
  // Der höchste Netzpunkt (Horn, Kamm, Feder) wandert mit, bestimmt aber nicht die Länge – sonst stauchte er den Helm
  const figKopfLaenge = dist(z.punkte.kopf, z.punkte.kopfOben);
  const kopfLaenge = figKopfLaenge / verhaeltnis;
  q.punkte.kopfOben = add(q.punkte.kopf, mul(norm(sub(q.punkte.kopf, q.punkte.becken)), kopfLaenge));
  const qe = abschnittEnden(q.punkte), ze = abschnittEnden(z.punkte);
  // Helm: Innenumfang der Punkte am Kopf auf der Höhe des größten Kopfumfangs (Abstand über dem Kopfknochen wie bei der
  // Figur, auf die Quellgröße gerechnet)
  const amKopf = (i: number) => anteil(i, "kopf") > 0.5;
  let helmQuelle = innenUmfang(gedreht, amKopf, qe.kopf[0], qe.kopf[1], z.kopf.anteil * kopfLaenge, 0.05 * kopfLaenge);
  // Bloßer Kopf (Spielkörper, Kopf mit Hals): Punkte von Kopf oder Hals liegen innerhalb des Rings unter und im Kopf. Ein
  // Helm ist dort hohl (Halsöffnung) oder von einer Hülle umgeben – so kein Polster-Maß, der Kopf wird wie der Rest skaliert
  if (helmQuelle && blosserKopf(gedreht, (i) => anteil(i, "kopf") + anteil(i, "hals") > 0.5, qe.kopf[0], qe.kopf[1], kopfLaenge, helmQuelle / (2 * Math.PI), z.kopf.anteil * kopfLaenge)) helmQuelle = null;
  // Ganzer Körper mit Kopf, der nicht sicher als bloß erkannt wurde: Helm-Maß bleibt, die Meldung wird neutral
  let kopfAnteil = 0, gesamt = 0;
  for (let i = 0; i < n; i++) for (const g of gewichte[i]) ((gesamt += g.gewicht), g.knochen === "kopf" && (kopfAnteil += g.gewicht));
  const vieleAbschnitte = new Set(gewichte.flatMap((gw) => gw.filter((g) => g.gewicht > 0.5).map((g) => g.knochen))).size >= 8;
  const koerperartig = helmQuelle !== null && vieleAbschnitte && gesamt > 0 && kopfAnteil / gesamt < 0.3;
  // Kopfumfang und Polster sind mm: in Netzeinheiten (skaliertes Netzteil) umrechnen
  const helmZiel = (z.kopf.umfang + HELM_LUFT_UMFANG) * massstab;
  const quelle: Record<string, { kopf: Vek; ende: Vek; breite: number; tiefe: number }> = {};
  const ziel: Record<string, { kopf: Vek; ende: Vek; breite: number; tiefe: number }> = {};
  for (const a of ABSCHNITTE) {
    // quer: Quelle so, dass Ziel ÷ Quelle = Verhältnis der Körperhöhen (beim Helm: Ziel-Innenumfang ÷ Quell-Innenumfang)
    const f = a === "kopf" && helmQuelle ? helmZiel / helmQuelle : verhaeltnis;
    quelle[a] = { kopf: qe[a][0], ende: qe[a][1], breite: z.quer[a].breite / f, tiefe: z.quer[a].tiefe / f };
    ziel[a] = { kopf: ze[a][0], ende: ze[a][1], breite: z.quer[a].breite, tiefe: z.quer[a].tiefe };
  }
  const zuordnung = Object.fromEntries(ABSCHNITTE.map((a) => [a, a]));
  const matrizen = knochenSkalierung(quelle as UmrechnungsSkelett, ziel as UmrechnungsSkelett, zuordnung, held, { oben, verhaeltnis });
  const neu = lbs(gedreht, gewichte, matrizen);
  // Füße auf die Sohle der Figur: unter dem Knöchel senkrecht stauchen (oder strecken), so dass der tiefste Punkt am
  // Fuß auf der Sohle steht. Ab einem Viertel Fußgewicht ganz, darunter anteilig: ein Punkt am Knöchel, der zu ¾ am
  // (schräg stehenden) Unterschenkel hängt, käme sonst noch unter den Boden.
  // Steht der Fuß schon in der Quelle auf dem Boden (tiefster Fußpunkt ≈ tiefster Punkt überhaupt), kommt er auf die
  // Sohle; sonst (z. B. nur ein Knöchelschutz) wird er nur zurückgeholt, wenn er unter die Sohle ragt
  const VOLL = 0.25;
  const hoeheIn = (f: ArrayLike<number>, i: number) => f[3 * i] * oben[0] + f[3 * i + 1] * oben[1] + f[3 * i + 2] * oben[2];
  let boden = Infinity;
  for (let i = 0; i < n; i++) boden = Math.min(boden, hoeheIn(gedreht, i));
  const fuesse: Partial<Record<Seite, number>> = {};
  for (const s of SEITEN) {
    const a: Abschnitt = `fuss-${s}`;
    const kz = dot(z.punkte[`knoechel-${s}`], oben), sohle = dot(z.sohlen[s], oben);
    let tiefst = Infinity, tiefstQuelle = Infinity;
    for (let i = 0; i < n; i++)
      if (anteil(i, a) >= VOLL) {
        tiefst = Math.min(tiefst, hoeheIn(neu, i));
        tiefstQuelle = Math.min(tiefstQuelle, hoeheIn(gedreht, i));
      }
    const steht = tiefstQuelle - boden <= 0.02 * ausdehnung(qe, oben);
    const vorher = kz - tiefst, soll = kz - sohle;
    // Schwellen in mm (1 mm, 0,01 mm), im Maßstab der Netzeinheiten
    if (!Number.isFinite(tiefst) || vorher < massstab || soll < massstab || Math.abs(tiefst - sohle) < 0.01 * massstab || (!steht && tiefst > sohle)) continue;
    const f = soll / vorher;
    // Strecken nur, wenn ein ganzer Fuß da ist: reicht das Fußstück nicht einmal bis zur halben Knöchelhöhe der Puppe,
    // ist es ein Rand (Beinschiene, Knöchelschutz) – den bis zur Sohle zu ziehen, verzerrte ihn
    if (f > 2) continue;
    for (let i = 0; i < n; i++) {
      const w = Math.min(1, anteil(i, a) / VOLL);
      const hp = hoeheIn(neu, i);
      if (w > 0 && hp < kz) neu.set(add([neu[3 * i], neu[3 * i + 1], neu[3 * i + 2]], mul(oben, w * (kz - (kz - hp) * f - hp))), 3 * i);
    }
    // in mm, je Seite der Figur (gespiegelt: die Seiten sind oben getauscht)
    fuesse[spiegel ? (s === "links" ? "rechts" : "links") : s] = (sohle - tiefst) / massstab;
  }
  // Haut des Ergebnisses: jeder Knochen mit der Matrix seines Abschnitts (Platzhalter im Ursprung bleiben). Das
  // Stauchen der Füße ist eine Korrektur der Form, nicht der Gelenke: die Knochen bleiben auf den Gelenken der Figur
  const knochen = quellKnochen.map((k, i): Knochen => {
    if (len([k.bindung[12], k.bindung[13], k.bindung[14]]) <= 1e-3) return k;
    const m = matMal(matrizen.get(q.abschnittJeKnochen[i])!, matMal(drehung, k.bindung));
    return { ...k, bindung: starr(m, [m[12], m[13], m[14]]) };
  });
  const hinweise: string[] = [];
  if (q.ohneRolle) hinweise.push(tr`${q.ohneRolle} Knochen ohne bekannte Rolle bewegen sich mit dem Rumpf`);
  if (ohne) hinweise.push(tr`${ohne} Punkte hängen an keinem Knochen und bleiben, wo sie sind`);
  // Innenumfang danach: quer skaliert die Kopfmatrix gleichmäßig – Faktor an einer Senkrechten zur Quellachse ablesen
  let helm: AnpassenErgebnis["helm"] = null;
  if (helmQuelle) {
    const mk = matrizen.get("kopf")!;
    const achse = norm(sub(qe.kopf[1], qe.kopf[0]));
    const quer = norm(Math.abs(achse[0]) < 0.9 ? sub([1, 0, 0], mul(achse, achse[0])) : sub([0, 1, 0], mul(achse, achse[1])));
    const faktor = len([mk[0] * quer[0] + mk[4] * quer[1] + mk[8] * quer[2], mk[1] * quer[0] + mk[5] * quer[1] + mk[9] * quer[2], mk[2] * quer[0] + mk[6] * quer[1] + mk[10] * quer[2]]);
    helm = { umfang: (faktor * helmQuelle) / massstab, ziel: helmZiel / massstab, kopfumfang: z.kopf.umfang, ...(koerperartig && { unsicher: true }) };
  }
  return { positionen: neu, haut: { knochen, indizes: haut.indizes, gewichte: haut.gewichte, ursprung: { positionen: quellPos, knochen: quellKnochen } }, hinweise, fuesse, helm };
}

// a · b, spaltenweise (erst b, dann a)
function matMal(a: readonly number[], b: readonly number[]): number[] {
  const r = new Array<number>(16).fill(0);
  for (let s = 0; s < 4; s++) for (let zl = 0; zl < 4; zl++) for (let i = 0; i < 4; i++) r[s * 4 + zl] += a[i * 4 + zl] * b[s * 4 + i];
  return r;
}

// Starre Lage aus einer (geschert/skalierten) Matrix: Achsen nach Gram-Schmidt, Ursprung `gelenk`
function starr(m: readonly number[], gelenk: V): Matrix4 {
  const x = norm([m[0], m[1], m[2]]);
  const y0: V = [m[4], m[5], m[6]];
  const y = norm(sub(y0, mul(x, dot(y0, x))));
  let zz: V = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  if (dot(zz, [m[8], m[9], m[10]]) < 0) zz = mul(zz, -1);
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, zz[0], zz[1], zz[2], 0, gelenk[0], gelenk[1], gelenk[2], 1];
}

/**
 * Innenumfang eines Rings aus Punkten um die Achse kopf → ende, auf der Höhe `hoehe` (mm über `kopf`, ± `band`): je 5°-Sektor
 * um die Mitte der Punkte der innerste Punkt, Umfang der konvexen Hülle dieser Punkte. Umschließen die Punkte die Achse nicht
 * (weniger als 9 von 12 Sektoren zu 30° belegt), null. Offene Ringe (C-Form, Gesicht frei, bis 90° Lücke): die Mitte kommt
 * aus einem Kreis durch die Punkte und eine große Lücke (über 30°) wird als Bogen zwischen den Randpunkten gerechnet, nicht als Sehne; kleine Lücken überbrückt die Hülle.
 */
export function innenUmfang(pos: ArrayLike<number>, auswahl: (i: number) => boolean, kopf: Vek, ende: Vek, hoehe: number, band: number): number | null {
  const d = sub(ende, kopf), l = len(d);
  if (l < 1e-6) return null;
  const a = mul(d, 1 / l);
  const u = norm(Math.abs(a[0]) < 0.9 ? sub([1, 0, 0], mul(a, a[0])) : sub([0, 1, 0], mul(a, a[1])));
  const v: V = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
  const ebene: [number, number][] = [];
  for (let i = 0; i < pos.length / 3; i++) {
    if (!auswahl(i)) continue;
    const r = sub([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], kopf);
    if (Math.abs(dot(r, a) - hoehe) <= band) ebene.push([dot(r, u), dot(r, v)]);
  }
  if (ebene.length < 9) return null;
  const SEKTOREN = 72;
  const sektoren = (mx: number, my: number) => {
    const innen: ({ w: number; r: number } | undefined)[] = new Array(SEKTOREN);
    const grob = new Set<number>();
    for (const [x, y] of ebene) {
      const r = Math.hypot(x - mx, y - my);
      if (r < 1e-6) continue;
      const w = Math.atan2(y - my, x - mx) + Math.PI;
      const k = Math.min(SEKTOREN - 1, Math.floor((w / (2 * Math.PI)) * SEKTOREN));
      grob.add(Math.floor(k / 6));
      if (!innen[k] || r < innen[k]!.r) innen[k] = { w, r };
    }
    return { innen, grob };
  };
  let mx = ebene.reduce((s, p) => s + p[0], 0) / ebene.length, my = ebene.reduce((s, p) => s + p[1], 0) / ebene.length;
  let s = sektoren(mx, my);
  if (s.grob.size < 9) return null;
  // Größte zusammenhängende Lücke zwischen belegten Sektoren (Winkel). Nur eine große Lücke (offener Helm) wird als Bogen
  // gerechnet; kleine Lücken eines grob vernetzten, geschlossenen Rings überbrückt die Hülle wie bisher mit der Sehne
  const GROSSE_LUECKE = (30 * Math.PI) / 180;
  const groessteLuecke = (innen: ({ w: number; r: number } | undefined)[]) => {
    const w = innen.filter((e): e is { w: number; r: number } => !!e).map((e) => e.w).sort((p, q) => p - q);
    let m = 0;
    for (let i = 0; i < w.length; i++) m = Math.max(m, (i + 1 < w.length ? w[i + 1] : w[0] + 2 * Math.PI) - w[i]);
    return w.length ? m : 2 * Math.PI;
  };
  // Lücke? Der Mittelwert der Punkte eines Bogens liegt neben dem Mittelpunkt: Kreis durch die innersten Punkte legen
  if (groessteLuecke(s.innen) > GROSSE_LUECKE) {
    const c = kreisMitte(s.innen.filter((e): e is { w: number; r: number } => !!e).map(({ w, r }): [number, number] => [mx - r * Math.cos(w), my - r * Math.sin(w)]));
    if (c) {
      [mx, my] = c;
      s = sektoren(mx, my);
      if (s.grob.size < 9) return null;
    }
  }
  const punkte = s.innen.filter((e): e is { w: number; r: number } => !!e);
  // Große Lücken als Bogen auffüllen (Punkte im 5°-Takt, Radius zwischen den beiden Randpunkten der Lücke übergehend)
  const fuell: { w: number; r: number }[] = [];
  const geord = punkte.map((e) => ({ ...e })).sort((p, q) => p.w - q.w);
  for (let i = 0; i < geord.length; i++) {
    const von = geord[i], bisP = geord[(i + 1) % geord.length];
    const bis = i + 1 < geord.length ? bisP.w : bisP.w + 2 * Math.PI;
    const luecke = bis - von.w;
    if (luecke <= GROSSE_LUECKE) continue;
    const schritte = Math.ceil(luecke / ((2 * Math.PI) / SEKTOREN));
    for (let j = 1; j < schritte; j++) fuell.push({ w: von.w + (luecke * j) / schritte, r: von.r + ((bisP.r - von.r) * j) / schritte });
  }
  // Hülle der innersten Punkte: Einzelnes weiter innen (Augen, Zähne eines Kopfes darunter) wird überbrückt
  const ecken = konvexeHuelle([...punkte, ...fuell].map(({ w, r }): [number, number] => [r * Math.cos(w), r * Math.sin(w)]));
  let umfang = 0;
  for (let i = 0; i < ecken.length; i++) {
    const p1 = ecken[i], p2 = ecken[(i + 1) % ecken.length];
    umfang += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  }
  return umfang;
}

// Kreismitte durch Punkte (algebraische Anpassung nach Kåsa), null bei (fast) gerader Punktreihe
function kreisMitte(p: [number, number][]): [number, number] | null {
  const n = p.length;
  if (n < 3) return null;
  const x0 = p.reduce((t, q) => t + q[0], 0) / n, y0 = p.reduce((t, q) => t + q[1], 0) / n;
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of p) {
    const u = x - x0, w = y - y0;
    suu += u * u; suv += u * w; svv += w * w; suuu += u * u * u; svvv += w * w * w; suvv += u * w * w; svuu += w * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9 * Math.max(1, suu * svv)) return null;
  const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu);
  return [x0 + (b1 * svv - b2 * suv) / det, y0 + (suu * b2 - suv * b1) / det];
}

/**
 * Ist der Kopf bloß (kein Helm)? Dann liegen Punkte von Kopf oder Hals nahe der Achse zwischen halber Kopfhöhe unter dem
 * Kopfknochen und seinem Ansatz – der Hals oder der Boden des Kopfes (mindestens drei). Sitzt um den Ring aber eine
 * zweite, weiter außen liegende Hülle (mindestens sechs Punkte von Kopf oder Hals zwischen 1,25- und 3-fachem Ringradius
 * bis knapp über der Messhöhe: Helm um den Kopf, Halsschutz, Kettenhaube), liegt der Hals im Helm – dann ist es keiner.
 */
function blosserKopf(pos: ArrayLike<number>, amKoerper: (i: number) => boolean, kopf: Vek, ende: Vek, kopfLaenge: number, innenRadius: number, hoehe: number): boolean {
  const a = norm(sub(ende, kopf));
  let treffer = 0, aussen = 0;
  for (let i = 0; i < pos.length / 3; i++) {
    if (!amKoerper(i)) continue;
    const r = sub([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], kopf);
    const t = dot(r, a);
    const ab = len(sub(r, mul(a, t)));
    if (t >= -0.5 * kopfLaenge && t <= hoehe + 0.15 * kopfLaenge && ab > 1.25 * innenRadius && ab < 3 * innenRadius) aussen++;
    if (t < -0.5 * kopfLaenge || t > 0.1 * kopfLaenge) continue;
    if (ab < 0.6 * innenRadius) treffer++;
  }
  return treffer >= 3 && aussen < 6;
}

// Drehung (um den Ursprung), die den Rahmen der Quelle (oben = Becken → Kopf, links = rechte → linke Schulter) auf den
// der Figur legt
function ausrichtung(q: Readonly<Record<string, V>>, z: Readonly<Record<string, V>>): number[] {
  const rahmen = (p: Readonly<Record<string, V>>): [V, V, V] => {
    const oben = norm(sub(p.kopf, p.becken));
    const l = sub(p["schulter-links"], p["schulter-rechts"]);
    const links = norm(sub(l, mul(oben, dot(l, oben))));
    return [oben, links, [oben[1] * links[2] - oben[2] * links[1], oben[2] * links[0] - oben[0] * links[2], oben[0] * links[1] - oben[1] * links[0]]];
  };
  const a = rahmen(q), b = rahmen(z);
  // R = Σ b_k · a_kᵀ (spaltenweise 4×4)
  const r = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  for (let k = 0; k < 3; k++) for (let s = 0; s < 3; s++) for (let zl = 0; zl < 3; zl++) r[s * 4 + zl] += b[k][zl] * a[k][s];
  return r;
}

// Konvexe Hülle in der Ebene (Andrew), gegen den Uhrzeigersinn
function konvexeHuelle(p: [number, number][]): [number, number][] {
  const q = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (q.length < 3) return q;
  const kreuz = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const unten: [number, number][] = [], oben: [number, number][] = [];
  for (const x of q) {
    while (unten.length >= 2 && kreuz(unten[unten.length - 2], unten[unten.length - 1], x) <= 0) unten.pop();
    unten.push(x);
  }
  for (const x of q.reverse()) {
    while (oben.length >= 2 && kreuz(oben[oben.length - 2], oben[oben.length - 1], x) <= 0) oben.pop();
    oben.push(x);
  }
  return [...unten.slice(0, -1), ...oben.slice(0, -1)];
}
