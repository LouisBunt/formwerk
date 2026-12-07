// Skizzen-Bedingungen und -Maße als reine Modell-Funktionen – Befehle und Ansicht rufen sie auf, der
// Löser läuft über skizze/modell.ts.
//
// - bedingungAnlegen: eine Bedingung, die widerspricht („widerspricht ‚waagrecht‘ an Linie 3“) oder nichts mehr
//   bestimmt („schon bestimmt“), wird nicht angelegt; die Beteiligten kommen als Nummern zurück (rot aufleuchten).
// - massAnlegen: treibt den Löser; würde es überbestimmen, entsteht es getrieben (nur Anzeige, Wert vom Löser).
//   massAendern löst mit dem neuen Wert neu; unlösbar → altes Modell, die Meldung nennt die hinderlichen Bedingungen.
// - autoBedingungen: beim Zeichnen aus Lage und Fang (Tabelle unten) – je Kandidat einmal gelöst, Überzähliges fällt weg.

import type { Punkt, PunktQuelle } from "../befehle/rahmen.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { skizzenRefsFehler } from "../daten/schema.ts";
import * as G from "./geom2d.ts";
import { type BedingungsArt, entartet, loesenMitBefund, loeserBereit, type MassArt, type SkBedingung, type SkElement, type SkizzenModell, type SkMass, skizzenStatus } from "./modell.ts";
import { Bau, elementVon, formVon, punktLage, type UV } from "./skizze.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const BEDINGUNG_NAMEN: Readonly<Record<BedingungsArt, string>> = {
  deckungsgleich: "deckungsgleich",
  punktAufKurve: tr("Punkt auf Kurve"),
  waagrecht: "waagrecht",
  senkrecht: "senkrecht",
  waagrechtPunkte: tr("waagrecht (Punkte)"),
  senkrechtPunkte: tr("senkrecht (Punkte)"),
  parallel: "parallel",
  rechtwinklig: "rechtwinklig",
  kollinear: "kollinear",
  tangential: "tangential",
  gleich: "gleich",
  konzentrisch: "konzentrisch",
  mittelpunkt: tr("Mittelpunkt"),
  symmetrisch: "symmetrisch",
  fest: "fest",
};
// Glyphen im Skizzenmodus; deckungsgleich ■ nur beim Überfahren
export const BEDINGUNG_SYMBOLE: Readonly<Record<BedingungsArt, string>> = {
  waagrecht: "─",
  senkrecht: "│",
  parallel: "∥",
  rechtwinklig: "⊥",
  tangential: "⌒",
  gleich: "=",
  konzentrisch: "◎",
  mittelpunkt: "△",
  symmetrisch: "⋈",
  fest: "⊠",
  deckungsgleich: "■",
  punktAufKurve: "◦",
  kollinear: "⫽",
  waagrechtPunkte: "⋯",
  senkrechtPunkte: "⋮",
};
export const MASS_NAMEN: Readonly<Record<MassArt, string>> = { abstand: tr("Abstand"), abstandX: tr("Abstand waagrecht"), abstandY: tr("Abstand senkrecht"), laenge: tr("Länge"), radius: tr("Radius"), durchmesser: tr("Durchmesser"), winkel: tr("Winkel"), versatz: tr("Versatz") };

// Was angeklickt werden muss (manuelle Bedingung): p = Punkt, l = Linie, r = Kreis/Bogen, k = Kurve (Linie oder rund)
export type Slot = "p" | "l" | "r" | "k";
export const BEDINGUNG_SLOTS: Readonly<Partial<Record<BedingungsArt, readonly Slot[]>>> = {
  waagrecht: ["l"],
  senkrecht: ["l"],
  parallel: ["l", "l"],
  rechtwinklig: ["l", "l"],
  kollinear: ["l", "l"],
  tangential: ["k", "k"],
  gleich: ["k", "k"],
  konzentrisch: ["r", "r"],
  mittelpunkt: ["p", "l"],
  symmetrisch: ["p", "p", "l"],
  fest: ["p"],
  deckungsgleich: ["p", "p"],
};
// Tasten der Wahlgruppe „Art“
export const BEDINGUNG_TASTEN: readonly [BedingungsArt, string][] = [
  ["waagrecht", "h"],
  ["senkrecht", "v"],
  ["parallel", "p"],
  ["rechtwinklig", "r"],
  ["tangential", "t"],
  ["gleich", "g"],
  ["konzentrisch", "o"],
  ["mittelpunkt", "m"],
  ["symmetrisch", "s"],
  ["fest", "f"],
  ["deckungsgleich", "k"],
  ["kollinear", "l"],
];

// „Linie 3“, „Kreis 5“, „Bogen 7“, „Punkt 2“
export function teilName(m: SkizzenModell, n: number): string {
  const e = elementVon(m, n);
  if (e) return `${e.art === "linie" ? tr("Linie") : e.art === "kreis" ? tr("Kreis") : tr("Bogen")} ${n}`;
  return tr`Punkt ${n}`;
}
export function bedingungText(m: SkizzenModell, b: Pick<SkBedingung, "art" | "refs">): string {
  return `‚${BEDINGUNG_NAMEN[b.art]}‘ an ${b.refs.map((r) => teilName(m, r)).join(" / ")}`;
}
function regelText(m: SkizzenModell, n: number): string {
  const b = m.bedingungen.find((x) => x.n === n);
  if (b) return bedingungText(m, b);
  const x = m.masse.find((y) => y.n === n);
  return x ? tr`Maß ${zahlText(x.wert)}${x.art === "winkel" ? "°" : " mm"} an ${x.refs.map((r) => teilName(m, r)).join(" / ")}` : tr`Bedingung ${n}`;
}
export const zahlText = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });

export type Anlegen = { ok: true; modell: SkizzenModell; n: number; getrieben?: boolean } | { ok: false; fehler: string; beteiligte: number[]; regeln?: number[] };

// Elemente, die eine Regel berührt: genannte Elemente und die, deren Punkte sie nennt
export function beteiligteElemente(m: SkizzenModell, refs: readonly number[]): number[] {
  const aus = new Set<number>();
  for (const r of refs) for (const e of m.elemente) if (e.n === r || e.p.includes(r)) aus.add(e.n);
  return [...aus];
}
// Teile (Punkte und Elemente), die mit den refs zusammenhängen – Kandidaten für einen Widerspruch
function umfeld(m: SkizzenModell, refs: readonly number[]): Set<number> {
  const aus = new Set<number>(refs);
  for (const e of beteiligteElemente(m, refs)) {
    aus.add(e);
    for (const p of elementVon(m, e)!.p) aus.add(p);
  }
  return aus;
}

// Gelöst ohne Widerspruch, ohne Entartung (Ausgleich einer Löser-Abweichung, skizze/modell.ts) – Grundlage aller Prüfungen
function sauber(vor: SkizzenModell, m: SkizzenModell): boolean {
  const e = loesenMitBefund(m);
  return !!e?.ok && !e.widerspruechlich.length && !entartet(vor, e.modell).length;
}

// Welche bestehenden Regeln widersprechen der neuen `n` in `neu`? Erst die, die der Löser nennt; sonst (Entartung)
// die im Umfeld, ohne die das Modell sauber wird.
function widersacher(alt: SkizzenModell, neu: SkizzenModell, n: number, genannt: readonly number[]): number[] {
  const regeln = [...neu.bedingungen, ...neu.masse];
  const refs = regeln.find((x) => x.n === n)!.refs;
  const nah = umfeld(neu, refs);
  const liste = genannt.filter((x) => x !== n);
  if (liste.length) {
    const nahe = liste.filter((x) => regeln.find((y) => y.n === x)?.refs.some((r) => nah.has(r)));
    return nahe.length ? nahe : liste;
  }
  const aus: number[] = [];
  for (const x of regeln) {
    if (x.n === n || !x.refs.some((r) => nah.has(r))) continue;
    const ohne: SkizzenModell = { ...neu, bedingungen: neu.bedingungen.filter((y) => y.n !== x.n), masse: neu.masse.filter((y) => y.n !== x.n) };
    if (sauber(alt, ohne)) aus.push(x.n);
  }
  // keine einzelne behebt es (der Widerspruch hängt am ganzen Umriss): die Regeln am selben Teil nennen
  return aus.length ? aus : regeln.filter((x) => x.n !== n && x.refs.some((r) => refs.includes(r))).map((x) => x.n);
}

function abgelehnt(alt: SkizzenModell, neu: SkizzenModell, n: number, genannt: readonly number[]): Anlegen {
  const w = widersacher(alt, neu, n, genannt);
  const refs = [...neu.bedingungen, ...neu.masse].find((x) => x.n === n)!.refs;
  const beteiligte = beteiligteElemente(neu, [...refs, ...w.flatMap((x) => [...neu.bedingungen, ...neu.masse].find((y) => y.n === x)?.refs ?? [])]);
  return { ok: false, fehler: w.length ? tr`widerspricht ${w.map((x) => regelText(alt, x)).join(", ")}` : tr("widerspricht den bestehenden Bedingungen"), beteiligte, regeln: w };
}

// Eine Bedingung anlegen (ein Schritt). Ohne Löser wird sie nur gespeichert (unwirksam, Statusleiste „Löser fehlt“).
export function bedingungAnlegen(m: SkizzenModell, art: BedingungsArt, refs: number[], o: { auto?: boolean } = {}): Anlegen {
  const falsch = skizzenRefsFehler(m, art, refs);
  if (falsch) return { ok: false, fehler: `${BEDINGUNG_NAMEN[art]}: ${falsch}`, beteiligte: beteiligteElemente(m, refs) };
  const b = new Bau(m);
  const n = b.bedingung(art, refs, !!o.auto);
  if (!loeserBereit()) return { ok: true, modell: b.modell, n };
  const vor = skizzenStatus(m);
  const e = loesenMitBefund(b.modell)!;
  // Überzählig, aber erfüllbar (lösbar) = schon bestimmt; nicht lösbar = Widerspruch
  if (!e.ok || e.widerspruechlich.includes(n)) return abgelehnt(m, b.modell, n, e.widerspruechlich);
  if (entartet(m, e.modell).length) return abgelehnt(m, b.modell, n, []);
  const vorOk = vor.geladen && vor.status !== "fehler" && !vor.widerspruechlich.length;
  if (e.ueberzaehlig.includes(n) || (vorOk && e.freiheitsgrade >= vor.freiheitsgrade)) return { ok: false, fehler: tr("schon bestimmt"), beteiligte: beteiligteElemente(m, refs) };
  return { ok: true, modell: e.modell, n };
}

// Bedingungen bzw. Maße löschen (Schritt „Bedingung gelöscht“); danach neu gelöst (die Freiheitsgrade steigen)
export function regelnLoeschen(m: SkizzenModell, ns: readonly number[]): SkizzenModell {
  const weg = new Set(ns);
  const ohne: SkizzenModell = { ...m, bedingungen: m.bedingungen.filter((b) => !weg.has(b.n)), masse: m.masse.filter((x) => !weg.has(x.n)) };
  // eine virtuelle Ecke (Rundung), an der nichts mehr hängt, fällt mit weg
  const genannt = new Set([...ohne.bedingungen, ...ohne.masse].flatMap((x) => x.refs));
  const gebraucht = new Set(ohne.elemente.flatMap((e) => e.p));
  const punkte = ohne.punkte.filter((p) => gebraucht.has(p.n) || genannt.has(p.n) || ![...m.bedingungen, ...m.masse].some((b) => weg.has(b.n) && b.refs.includes(p.n)));
  return { ...ohne, punkte };
}

// ── Maße ─────────────────────────────────────────────────────────────────────────────────────────────────
// Wertebereich: > 0, Winkel 0 < w < 180
export function massWertFehler(art: MassArt, wert: number): string | null {
  if (!Number.isFinite(wert) || !(wert > 0)) return tr("Der Wert muss größer als 0 sein");
  if (art === "winkel" && !(wert < 180)) return tr("Der Winkel muss zwischen 0° und 180° liegen");
  return null;
}

// Istwert eines Maßes: als getriebenes Maß gelöst (Löser-Semantik, Winkel in °). null ohne Löser oder ohne Lösung
export function istwert(m: SkizzenModell, art: MassArt, refs: number[], extra: Partial<SkMass> = {}): number | null {
  const b = new Bau(m);
  const n = b.nummer();
  b.modell.masse.push({ n, art, refs, wert: 1, lage: [0, 0], getrieben: true, ...extra });
  const e = loesenMitBefund(b.modell);
  if (!e?.ok) return geometrischerIstwert(m, art, refs);
  return e.modell.masse.find((x) => x.n === n)?.wert ?? null;
}
// Ohne Löser: die Geometrie messen (Abstand, Länge, Radius)
function geometrischerIstwert(m: SkizzenModell, art: MassArt, refs: number[]): number | null {
  const lage = (n: number) => punktLage(m, n);
  const e0 = elementVon(m, refs[0]);
  if (art === "laenge" && e0?.art === "linie") return G.abstand(lage(e0.p[0]), lage(e0.p[1]));
  if ((art === "radius" || art === "durchmesser") && e0 && e0.art !== "linie") {
    const f = formVon(m, e0) as G.Bogen | Extract<G.Form2, { art: "kreis" }>;
    return art === "radius" ? f.r : 2 * f.r;
  }
  if (refs.length === 2 && !e0 && !elementVon(m, refs[1])) {
    const a = lage(refs[0]), b = lage(refs[1]);
    return art === "abstandX" ? Math.abs(b[0] - a[0]) : art === "abstandY" ? Math.abs(b[1] - a[1]) : G.abstand(a, b);
  }
  return null;
}

// Ein Maß anlegen. wert undefined = der Istwert (fixiert). Würde es überbestimmen: getrieben (Wert vom Löser).
export function massAnlegen(m: SkizzenModell, art: MassArt, refs: number[], wert: number | undefined, lage: UV, extra: Partial<SkMass> = {}): Anlegen {
  const falsch = skizzenRefsFehler(m, art, refs);
  if (falsch) return { ok: false, fehler: `${MASS_NAMEN[art]}: ${falsch}`, beteiligte: beteiligteElemente(m, refs) };
  let ist = wert ?? istwert(m, art, refs, extra);
  if (ist === null) return { ok: false, fehler: tr("Das lässt sich nicht bemaßen"), beteiligte: beteiligteElemente(m, refs) };
  if (art === "winkel" && wert === undefined && ist >= 180) {
    // gemessen gegen den Uhrzeigersinn über 180°: dieselbe Lage als Gegenrichtung (0 < w < 180)
    ist -= 180;
    extra = { ...extra, ...(extra.gegenrichtung ? { gegenrichtung: undefined } : { gegenrichtung: true as const }) };
    if (!extra.gegenrichtung) delete extra.gegenrichtung;
  }
  const f = massWertFehler(art, ist);
  if (f) return { ok: false, fehler: f, beteiligte: [] };
  const b = new Bau(m);
  const n = b.nummer();
  const neu: SkMass = { n, art, refs, wert: ist, lage: [lage[0], lage[1]], ...extra };
  b.modell.masse.push(neu);
  if (!loeserBereit()) return { ok: true, modell: b.modell, n };
  const vor = skizzenStatus(m);
  const e = loesenMitBefund(b.modell)!;
  const vorOk = vor.geladen && vor.status !== "fehler" && !vor.widerspruechlich.length;
  let ueber = e.ueberzaehlig.includes(n) || (e.ok && vorOk && e.freiheitsgrade >= vor.freiheitsgrade);
  if (!ueber && (!e.ok || e.widerspruechlich.length) && wert !== undefined) {
    // anderer Wert als der Istwert: überbestimmt es (mit dem Istwert überzählig), wird es getrieben (wie Fusion)
    const probeWert = istwert(m, art, refs, extra);
    if (probeWert !== null) {
      const p = new Bau(m);
      p.nummer();
      p.modell.masse.push({ ...neu, wert: probeWert });
      const ep = loesenMitBefund(p.modell)!;
      ueber = ep.ueberzaehlig.includes(n) || (ep.ok && vorOk && ep.freiheitsgrade >= vor.freiheitsgrade);
    }
  }
  if (ueber) {
    // getrieben: nur Anzeige, der Löser misst
    const g = new Bau(m);
    g.nummer();
    g.modell.masse.push({ ...neu, getrieben: true });
    const eg = loesenMitBefund(g.modell);
    if (!eg?.ok) return { ok: false, fehler: eg?.fehler ?? tr("keine Lösung"), beteiligte: [] };
    return { ok: true, modell: eg.modell, n, getrieben: true };
  }
  if (!e.ok || e.widerspruechlich.length) return unloesbar(m, b.modell, n, e.widerspruechlich);
  if (entartet(m, e.modell).length) return unloesbar(m, b.modell, n, []);
  return { ok: true, modell: e.modell, n };
}

function unloesbar(alt: SkizzenModell, neu: SkizzenModell, n: number, genannt: readonly number[]): Anlegen {
  const w = widersacher(alt, neu, n, genannt);
  return { ok: false, fehler: w.length ? tr`unlösbar – es hindern ${w.map((x) => regelText(alt, x)).join(", ")}` : tr("unlösbar"), beteiligte: beteiligteElemente(neu, [...w.flatMap((x) => [...neu.bedingungen, ...neu.masse].find((y) => y.n === x)?.refs ?? [])]), regeln: w };
}

// Wert eines treibenden Maßes ändern („Maß 40 → 50 mm“). Getriebene Maße ändern sich nicht (nur Anzeige).
export function massAendern(m: SkizzenModell, n: number, wert: number, formel?: string | null): Anlegen {
  const x = m.masse.find((y) => y.n === n);
  if (!x) return { ok: false, fehler: tr("Maß fehlt"), beteiligte: [] };
  if (x.getrieben) return { ok: false, fehler: tr("Getriebenes Maß – erst in den Eigenschaften auf treibend umschalten"), beteiligte: [] };
  const f = massWertFehler(x.art, wert);
  if (f) return { ok: false, fehler: f, beteiligte: [] };
  const neu: SkizzenModell = {
    ...m,
    masse: m.masse.map((y) => {
      if (y.n !== n) return y;
      if (formel === null) {
        const { formel: _weg, ...rest } = y;
        void _weg;
        return { ...rest, wert };
      }
      if (typeof formel === "string") return { ...y, wert, formel };
      return { ...y, wert };
    }),
  };
  if (!loeserBereit()) return { ok: true, modell: neu, n };
  const e = loesenMitBefund(neu)!;
  if (!e.ok || e.widerspruechlich.length) {
    if (x.art === "versatz") return { ok: false, fehler: e.fehler ?? tr("Versatz geht nicht"), beteiligte: x.ziele ?? [] };
    const w = widersacher(m, neu, n, e.widerspruechlich);
    return { ok: false, fehler: w.length ? tr`unlösbar – es hindern ${w.map((y) => regelText(m, y)).join(", ")}` : tr`unlösbar${e.fehler ? ` (${e.fehler})` : ""}`, beteiligte: beteiligteElemente(m, [...x.refs, ...w.flatMap((y) => [...m.bedingungen, ...m.masse].find((z) => z.n === y)?.refs ?? [])]), regeln: w };
  }
  if (entartet(m, e.modell).length) return unloesbar(m, neu, n, []);
  return { ok: true, modell: e.modell, n };
}

// Getrieben ↔ treibend (Eigenschaften): treibend nur, wenn widerspruchsfrei
export function getriebenUmschalten(m: SkizzenModell, n: number): Anlegen {
  const x = m.masse.find((y) => y.n === n);
  if (!x) return { ok: false, fehler: tr("Maß fehlt"), beteiligte: [] };
  if (x.art === "versatz") return { ok: false, fehler: tr("Ein Versatz treibt immer"), beteiligte: [] };
  if (!x.getrieben) {
    const neu: SkizzenModell = { ...m, masse: m.masse.map((y) => (y.n === n ? { ...y, getrieben: true as const } : y)) };
    const e = loesenMitBefund(neu);
    return { ok: true, modell: e?.ok ? e.modell : neu, n, getrieben: true };
  }
  const { getrieben: _g, ...ohne } = x;
  // gemessen über 180° (Winkel gegen den Uhrzeigersinn): als Gegenrichtung speichern, damit 0 < w < 180 gilt
  if (ohne.art === "winkel" && ohne.wert >= 180) {
    ohne.wert -= 180;
    if (ohne.gegenrichtung) delete ohne.gegenrichtung;
    else ohne.gegenrichtung = true;
  }
  const wf = massWertFehler(ohne.art, ohne.wert);
  if (wf) return { ok: false, fehler: wf, beteiligte: [] };
  const neu: SkizzenModell = { ...m, masse: m.masse.map((y) => (y.n === n ? ohne : y)) };
  if (!loeserBereit()) return { ok: true, modell: neu, n };
  const vor = skizzenStatus(m);
  const e = loesenMitBefund(neu)!;
  if (!e.ok || e.ueberzaehlig.includes(n) || e.freiheitsgrade >= vor.freiheitsgrade) return { ok: false, fehler: tr("würde überbestimmen – bleibt getrieben"), beteiligte: beteiligteElemente(m, x.refs) };
  return { ok: true, modell: e.modell, n };
}

// ── Automatisch beim Zeichnen (Tabelle) ─────────────────────────────────────────────────────────────────────────
const TOL = 1e-6; // mm: „liegt dort“
const WINKEL_TOL = (2 * Math.PI) / 180;
type Kandidat = { art: BedingungsArt; refs: number[] };

// Fang-Hinweis eines geklickten Punkts: woher die Hilfslinie kam (u/v von einem Merkpunkt → waagrecht-/senkrechtPunkte)
export interface FangHinweis {
  uv: UV;
  fang?: string;
  quelle?: PunktQuelle;
  von?: UV; // Ursprung der Hilfslinie in Ebenenkoordinaten
  // Ursprünge aller Hilfslinien durch den Punkt (Schnitt zweier Hilfslinien bzw. Hilfslinie × Kante); `von` ist der erste
  linien?: UV[];
}
export function fangHinweis(p: Punkt, uvVon: (q: Vec3) => UV, uvRoh?: UV): FangHinweis {
  const q = p.quelle;
  const linien = [q?.art === "hilfslinie" || q?.art === "kante" ? q.von : undefined, q?.zweiteLinie?.von].filter((x): x is Vec3 => !!x).map(uvVon);
  return { uv: uvRoh ?? uvVon(p.p), ...(p.fang && { fang: p.fang }), ...(q && { quelle: q }), ...(linien.length && { von: linien[0], linien }) };
}

const winkelZwischen = (a: G.P2, b: G.P2) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b)))));
// Linien-/Bogen-Enden: Punktnummer → Richtung, in der ein Anschluss weiterliefe (glatt: die beiden Richtungen zweier
// Elemente am gemeinsamen Punkt sind entgegengesetzt, rechtwinklig: 90°)
function endenVon(m: SkizzenModell, e: SkElement): { p: number; weg: G.P2 }[] {
  if (e.art === "kreis") return [];
  const f = formVon(m, e);
  const [pa, pb] = e.art === "linie" ? [e.p[0], e.p[1]] : [e.p[1], e.p[2]];
  return [
    { p: pa, weg: G.tangenteAmEnde(f, "a") },
    { p: pb, weg: G.tangenteAmEnde(f, "b") },
  ];
}

// Kandidaten aus Lage und Fang. alt = Modell vor dem Zeichnen, neu = mit den neuen Elementen.
export function autoKandidaten(alt: SkizzenModell, neu: SkizzenModell, neueElemente: readonly number[], hinweise: readonly FangHinweis[] = []): { kandidaten: Kandidat[]; modell: SkizzenModell } {
  const altPunkte = new Set(alt.punkte.map((p) => p.n));
  const neueEl = new Set(neueElemente);
  const elemente = neu.elemente.filter((e) => neueEl.has(e.n));
  const neuePunkte = neu.punkte.filter((p) => !altPunkte.has(p.n));
  const kandidaten: Kandidat[] = [];
  const schon = (art: BedingungsArt, refs: readonly number[]) => [...neu.bedingungen, ...kandidaten].some((b) => b.art === art && b.refs.length === refs.length && b.refs.every((r, i) => r === refs[i]));
  const dazu = (art: BedingungsArt, refs: number[]) => void (!schon(art, refs) && kandidaten.push({ art, refs }));
  let modell = neu;
  const zentrumVon = (n: number) => alt.elemente.find((e) => e.art !== "linie" && e.p[0] === n);
  // 1. neue Punkte gegen die alte Skizze
  for (const p of neuePunkte) {
    const q: G.P2 = [p.u, p.v];
    const da = alt.punkte.find((x) => G.abstand([x.u, x.v], q) <= TOL);
    const neuerKreis = elemente.find((e) => e.art === "kreis" && e.p[0] === p.n);
    if (da) {
      // genau dorthin legen (Fang rundet auf 1e-15)
      modell = { ...modell, punkte: modell.punkte.map((x) => (x.n === p.n ? { ...x, u: da.u, v: da.v } : x)) };
      const rund = zentrumVon(da.n);
      if (neuerKreis && rund) dazu("konzentrisch", [neuerKreis.n, rund.n]);
      else dazu("deckungsgleich", [p.n, da.n]);
      continue;
    }
    let gefunden = false;
    for (const e of alt.elemente) {
      if (e.art !== "linie") continue;
      const f = formVon(alt, e) as G.Linie;
      if (G.abstand(G.punktBei(f, 0.5), q) <= TOL) {
        dazu("mittelpunkt", [p.n, e.n]);
        gefunden = true;
        break;
      }
    }
    if (gefunden) continue;
    for (const e of alt.elemente) {
      const f = formVon(alt, e);
      if (G.naechster(f, q).abstand <= TOL) {
        dazu("punktAufKurve", [p.n, e.n]);
        break;
      }
    }
  }
  // 2. Hilfslinien von einem Merkpunkt der Skizze (nicht vom vorigen Punkt der Linie): waagrecht-/senkrechtPunkte – am
  //    Schnitt zweier Hilfslinien bzw. Hilfslinie × Kante für jede Linie (die Kante gibt Schritt 1 punktAufKurve)
  for (const h of hinweise) {
    if (h.fang !== "Hilfslinie" || !h.quelle?.richtung) continue;
    const p = modell.punkte.find((x) => !altPunkte.has(x.n) && G.abstand([x.u, x.v], h.uv) <= TOL);
    if (!p) continue;
    for (const von of h.linien ?? (h.von ? [h.von] : [])) {
      const q = modell.punkte.find((x) => G.abstand([x.u, x.v], von) <= TOL);
      if (!q || p.n === q.n) continue;
      const zusammen = elemente.some((e) => e.art === "linie" && e.p.includes(p.n) && G.abstand(punktLage(modell, e.p[0] === p.n ? e.p[1] : e.p[0]), von) <= TOL);
      if (zusammen) continue; // vom vorigen Punkt: waagrecht/senkrecht der Linie (unten)
      const du = Math.abs(p.u - q.u), dv = Math.abs(p.v - q.v);
      if (dv <= TOL && du > TOL) dazu("waagrechtPunkte", [q.n, p.n]);
      else if (du <= TOL && dv > TOL) dazu("senkrechtPunkte", [q.n, p.n]);
    }
  }
  // 3. neue Linien: waagrecht/senkrecht; an Nachbarn rechtwinklig (90° ± 2°) bzw. tangential an Bögen (± 2°)
  for (const e of elemente) {
    if (e.art !== "linie") continue;
    const a = punktLage(modell, e.p[0]), b = punktLage(modell, e.p[1]);
    const du = b[0] - a[0], dv = b[1] - a[1];
    const l = Math.hypot(du, dv);
    if (l <= TOL) continue;
    if (Math.abs(dv) <= 1e-9 * Math.max(1, l)) dazu("waagrecht", [e.n]);
    else if (Math.abs(du) <= 1e-9 * Math.max(1, l)) dazu("senkrecht", [e.n]);
  }
  // Nachbarschaften: Paare (neues Element, anderes Element) mit gemeinsamem Endpunkt – geteilt oder über
  // deckungsgleich verbunden (ein neuer Linienzug, der an einem Bogenende der Skizze beginnt)
  const verbunden = (a: number, b: number) =>
    a === b || [...modell.bedingungen, ...kandidaten].some((x) => x.art === "deckungsgleich" && ((x.refs[0] === a && x.refs[1] === b) || (x.refs[0] === b && x.refs[1] === a)));
  const alleEnden = modell.elemente.flatMap((e) => endenVon(modell, e).map((x) => ({ ...x, e })));
  for (const e of elemente) {
    for (const ende of endenVon(modell, e)) {
      for (const o of alleEnden) {
        if (o.e.n === e.n || !verbunden(o.p, ende.p)) continue;
        if (neueEl.has(o.e.n) && o.e.n < e.n) continue; // jedes neue Paar einmal
        const w = winkelZwischen(ende.weg, o.weg);
        if (e.art === "linie" && o.e.art === "linie") {
          if (Math.abs(w - Math.PI / 2) <= WINKEL_TOL) dazu("rechtwinklig", [o.e.n, e.n]);
        } else if (Math.abs(w - Math.PI) <= WINKEL_TOL) dazu("tangential", [o.e.n, e.n]);
      }
    }
  }
  return { kandidaten, modell };
}

// Kandidaten anlegen: je einer gelöst, Widersprüchliches und Überzähliges fällt still weg (automatisch, blass)
export function autoBedingungen(alt: SkizzenModell, neu: SkizzenModell, neueElemente: readonly number[], hinweise: readonly FangHinweis[] = []): SkizzenModell {
  const { kandidaten, modell } = autoKandidaten(alt, neu, neueElemente, hinweise);
  let m = modell;
  for (const k of kandidaten) {
    const r = bedingungAnlegen(m, k.art, k.refs, { auto: true });
    if (r.ok) m = r.modell;
  }
  return m;
}
