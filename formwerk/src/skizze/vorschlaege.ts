// Vorschläge beim Übernehmen alter Kurven: Der Löser `erkennen` findet fast waagrechte/senkrechte Linien,
// fast gleiche Punkte, fast tangentiale Kreise und fast parallele/rechtwinklige Linien (0,1 mm / 2°). Formwerk legt sie
// als blasse automatische Bedingungen mit `vorschlag: true` an – der Löser sieht sie nicht (skizze/modell.ts), die
// Geometrie bleibt also genau wie übernommen, bis der Nutzer einen Vorschlag bestätigt (✓, `skizze.vorschlag`) oder verwirft
// (×/Entf wie jede Bedingung).
//
// Auswahl gierig in der Reihenfolge waagrecht/senkrecht → deckungsgleich → tangential → rechtwinklig (nur Linien mit
// gemeinsamem Punkt) → parallel, je nach Abweichung: Ein Vorschlag bleibt, wenn er zusammen mit den schon gewählten
// (als wirksam gedacht) lösbar ist, nichts entarten lässt und Freiheitsgrade senkt – ein Rechteck bekommt so 4×
// waagrecht/senkrecht, aber kein überzähliges „parallel“. Höchstens VORSCHLAG_KANDIDATEN Proben und VORSCHLAG_ZEIT_MS
// (ab dem Erkennen gezählt); Skizzen über VORSCHLAG_GRENZE (modell.ts) bekommen keine Vorschläge.

import { entartet, loesenMitBefund, loeserBereit, type SkBedingung, type SkizzenModell, vorschlaegeErkennen } from "./modell.ts";
import { tr } from "../sprache/sprache.ts";

export const VORSCHLAG_KANDIDATEN = 150;
export const VORSCHLAG_ZEIT_MS = 1500;
const RANG: Readonly<Record<string, number>> = { waagrecht: 0, senkrecht: 0, deckungsgleich: 1, tangential: 2, rechtwinklig: 3, parallel: 4 };
const schluessel = (art: string, refs: readonly number[]) => `${art}:${[...refs].sort((a, b) => a - b).join(",")}`;

export interface VorschlagErgebnis {
  modell: SkizzenModell;
  anzahl: number;
  grund?: string; // warum keine (oder nicht alle) Vorschläge
}

// Vorschläge an den Teilen `neu` (Element- oder Punktnummern) anlegen
export function vorschlaegeAnlegen(m: SkizzenModell, neu: ReadonlySet<number>): VorschlagErgebnis {
  if (!loeserBereit()) return { modell: m, anzahl: 0 };
  const t0 = performance.now(); // die Zeit zählt ab hier: erkennen und das erste Lösen gehören dazu
  const roh = vorschlaegeErkennen(m);
  if (!roh) return { modell: m, anzahl: 0, grund: tr("zu viele Elemente für Vorschläge") };
  const da = new Set(m.bedingungen.map((b) => schluessel(b.art, b.refs)));
  const linienPunkte = new Map(m.elemente.filter((e) => e.art === "linie").map((e) => [e.n, e.p] as const));
  const verbunden = (a: number, b: number) => !!linienPunkte.get(a)?.some((p) => linienPunkte.get(b)?.includes(p));
  const kandidaten = roh
    .filter((v) => v.refs.some((r) => neu.has(r)) && !da.has(schluessel(v.art, v.refs)) && (v.art !== "rechtwinklig" || verbunden(v.refs[0], v.refs[1])))
    .sort((a, b) => RANG[a.art] - RANG[b.art] || a.abweichung - b.abweichung);
  const basis = loesenMitBefund(m);
  if (!basis?.ok) return { modell: m, anzahl: 0, grund: basis?.fehler };
  let fg = basis.freiheitsgrade;
  let probe = m; // die gewählten Vorschläge wirksam
  let aus = m;
  let anzahl = 0;
  let grund: string | undefined;
  for (const [i, k] of kandidaten.entries()) {
    if (fg === 0) break;
    if (i >= VORSCHLAG_KANDIDATEN || performance.now() - t0 > VORSCHLAG_ZEIT_MS) {
      grund = tr("weitere Vorschläge übersprungen (zu viele)");
      break;
    }
    const n = aus.naechste;
    const test: SkizzenModell = { ...probe, naechste: n + 1, bedingungen: [...probe.bedingungen, { n, art: k.art, refs: k.refs }] };
    const r = loesenMitBefund(test);
    if (!r?.ok || r.freiheitsgrade >= fg || entartet(test, r.modell).length) continue;
    fg = r.freiheitsgrade;
    probe = test;
    aus = { ...aus, naechste: n + 1, bedingungen: [...aus.bedingungen, { n, art: k.art, refs: k.refs, auto: true, vorschlag: true }] };
    anzahl++;
  }
  return { modell: aus, anzahl, ...(grund && { grund }) };
}

// Vorschläge bestätigen (ns leer/undefined = alle): sie werden wirksam, der Löser rückt die Geometrie zurecht
export function vorschlaegeAnnehmen(m: SkizzenModell, ns?: readonly number[]): { ok: true; modell: SkizzenModell; anzahl: number } | { ok: false; fehler: string; beteiligte: number[] } {
  const ziel = new Set((ns?.length ? m.bedingungen.filter((b) => ns.includes(b.n)) : m.bedingungen).filter((b) => b.vorschlag).map((b) => b.n));
  if (!ziel.size) return { ok: false, fehler: tr("Kein Vorschlag gewählt"), beteiligte: [] };
  const ohneFlag = (b: SkBedingung): SkBedingung => {
    const { vorschlag: _v, ...rest } = b;
    return rest;
  };
  const neu: SkizzenModell = { ...m, bedingungen: m.bedingungen.map((b) => (ziel.has(b.n) ? ohneFlag(b) : b)) };
  const r = loesenMitBefund(neu);
  if (!r) return { ok: true, modell: neu, anzahl: ziel.size }; // ohne Löser: gespeichert, wirkt später
  if (!r.ok) return { ok: false, fehler: tr`Vorschlag widerspricht den Bedingungen (${r.fehler ?? tr("keine Lösung")})`, beteiligte: r.widerspruechlich };
  const platt = entartet(neu, r.modell);
  if (platt.length) return { ok: false, fehler: tr("Vorschlag ließe ein Element auf 0 zusammenfallen"), beteiligte: platt };
  return { ok: true, modell: r.modell, anzahl: ziel.size };
}

export const vorschlaegeVon = (m: SkizzenModell) => m.bedingungen.filter((b) => b.vorschlag);
