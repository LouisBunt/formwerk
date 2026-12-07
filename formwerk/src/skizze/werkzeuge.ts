// Skizzen-Befehle für Bedingungen, Maße, Ecken und Versatz – nur im Skizzenmodus (per Fern: die
// gewählte Skizze). Die Modell-Regeln stehen in skizze/bedingungen.ts und skizze/ecken.ts, der Löser hinter
// skizze/modell.ts.
//
// - skizze.bedingung: Wahlgruppe „Art“ (h v p r t g o m s f k l), dann die Teile anklicken; ein Schritt je Bedingung.
//   Widerspruch/überzählig → abgelehnt, die Beteiligten leuchten 1 s rot (skizzenWarnung).
// - messen.mass (Umschalt+m): Linie → Länge; zwei Punkte, Punkt + Linie, zwei parallele Linien → Abstand (die
//   Mausseite beim Platzieren wählt waagrecht/senkrecht/schräg); Kreis/Bogen → Durchmesser/Radius (Tab); zwei Linien →
//   Winkel (Quadrant nach Mauslage). Das Feld ist mit dem Istwert vorbelegt, Enter löst neu.
// - skizze.massAendern {skizze, n, wert} („Maß 40 → 50 mm“), skizze.getrieben {skizze, n}, skizze.regelLoeschen
//   {skizze, n} – von der Oberfläche (Doppelklick auf die Zahl, Eigenschaften, × am Symbol).
// - kurven.ecke (b/c leiten im Skizzenmodus hierher): Rundung/Fase, Wert, dann Ecken anklicken (ein Schritt je Ecke).
// - kurven.versatz (o leitet hierher): Element der Kette anklicken, Abstand tippen oder ziehen; Seite folgt der Maus,
//   Tab dreht sie um.

import { signal } from "@preact/signals";
import { type Kontext, meldung, type Punkt, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { mitObjekt, type Teilauswahl } from "../szene/szene.ts";
import { koerpermassAnmelden, koerperMessen } from "../werkzeuge/koerpermass.ts";
import { aufEbeneProjizieren } from "../werkzeuge/mathe.ts";
import { BEDINGUNG_NAMEN, BEDINGUNG_SLOTS, BEDINGUNG_TASTEN, bedingungAnlegen, getriebenUmschalten, istwert, MASS_NAMEN, massAendern, massAnlegen, regelnLoeschen, type Slot, zahlText } from "./bedingungen.ts";
import { eckeAm, eckeFasen, eckeRunden, ketteAb, versatzAnlegen } from "./ecken.ts";
import { vorschlaegeAnnehmen } from "./vorschlaege.ts";
import * as G from "./geom2d.ts";
import { type BedingungsArt, eckeLoeser, type MassArt, type SkElement, type SkizzenModell, type SkMass, type VersatzForm, versatzRechnen } from "./modell.ts";
import { aenderbar, aktiveSkizze, sperrText } from "./modus.ts";
import { elementVon, flaechenKanten, formVon, kantenProjizierenInSkizze, konstruktionUmschalten, musterKreisInSkizze, musterLinearInSkizze, punktLage, type SkizzenObjekt, spiegelnInSkizze, type UV, uvVon } from "./skizze.ts";
import { tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

// Überfahrenes Bedingungssymbol bzw. Maß: die beteiligten Elemente leuchten in --ansicht-hover
export const skizzenHover = signal<{ id: string; regel: number; elemente: readonly number[] } | null>(null);

// Rot aufleuchtende Teile nach einer Ablehnung (1 s), die Ansicht färbt sie mit --ansicht-fehler
export const skizzenWarnung = signal<{ id: string; elemente: readonly number[] } | null>(null);
let warnUhr: ReturnType<typeof setTimeout> | null = null;
export function warnen(id: string, elemente: readonly number[]) {
  if (warnUhr) clearTimeout(warnUhr);
  skizzenWarnung.value = elemente.length ? { id, elemente } : null;
  warnUhr = setTimeout(() => ((skizzenWarnung.value = null), (warnUhr = null)), 1000);
}

// Die Skizze des Befehls: die aktive, per Fern die gewählte
// Die Skizze eines Befehls: die offene – per Fern auch die gewählte bzw. die der gewählten Elemente
export function skizzeZurHand(k: Kontext): SkizzenObjekt | undefined {
  const z = k.zustand();
  // Fern: die ausdrücklich adressierte Skizze (Elemente, dann Objekt) vor der im Fenster des Nutzers geöffneten
  if (k.quelle !== "nutzer") {
    const id = z.auswahl.teile.find((t) => t.art === "element")?.objekt ?? z.auswahl.objekte.find((x) => z.szene.objekte.get(x)?.art === "skizze");
    const x = id ? z.szene.objekte.get(id) : undefined;
    if (x?.art === "skizze") return x;
  }
  return aktiveSkizze(z.szene);
}
function skizzeDes(k: Kontext, was: string): SkizzenObjekt {
  const o = skizzeZurHand(k);
  if (!o) throw fehler(tr`${was} geht nur in einer Skizze – erst eine Skizze öffnen (Doppelklick)`);
  return aenderbar(o);
}
const jetztVon = (k: Kontext, id: string) => {
  const o = k.zustand().szene.objekte.get(id);
  return o?.art === "skizze" ? o : undefined;
};
const uvAus = (o: SkizzenObjekt, p: Punkt): UV => uvVon(o.ebene, aufEbeneProjizieren(o.ebene, p.roh ?? p.p));

function setzen(k: Kontext, o: SkizzenObjekt, modell: SkizzenModell, schritt: string, teile: number[] = [], ersetzen = false) {
  const z = k.zustand();
  // Der Stand von jetzt, nicht der vom Befehlsstart: wurde die Skizze gesperrt, während der Befehl fragte (Szenenbaum,
  // Fern), übernimmt er nichts – und Sperre, Name, Lage kommen nie aus einem älteren Stand zurück
  const jetzt = z.szene.objekte.get(o.id);
  const basis = jetzt?.art === "skizze" ? aenderbar(jetzt) : o;
  k.uebernehmen(
    schritt,
    { szene: mitObjekt(z.szene, { ...basis, modell }), auswahl: { objekte: [o.id], teile: teile.map((n): Teilauswahl => ({ objekt: o.id, art: "element", tag: n })) } },
    ersetzen ? { ersetzen: true } : undefined,
  );
}

// Getroffenes Teil: ein Punkt (nah an einem Endpunkt: 15 % der Länge, höchstens 2 mm) oder das Element
export type Teil = { art: "punkt"; n: number } | { art: "element"; n: number; e: SkElement };
// Ein Teil aus seiner Nummer (vorgewählt bzw. per Fern): Element oder Punkt
function teilVon(o: SkizzenObjekt, n: number): Teil | null {
  const e = elementVon(o.modell, n);
  if (e) return { art: "element", n, e };
  return o.modell.punkte.some((x) => x.n === n) ? { art: "punkt", n } : null;
}
// Vorgewählte Nummern dieser Skizze (Elemente und Punkte), in Auswahlreihenfolge
const vorgewaehlteNummern = (k: Kontext, id: string) => k.zustand().auswahl.teile.filter((t) => t.objekt === id && t.art === "element").map((t) => t.tag);
export function teilAn(o: SkizzenObjekt, p: Punkt): Teil | null {
  if (p.objekt !== o.id || p.tag === undefined) return null;
  const e = elementVon(o.modell, p.tag);
  if (!e) return o.modell.punkte.some((x) => x.n === p.tag) ? { art: "punkt", n: p.tag } : null;
  const q = uvAus(o, p);
  const f = formVon(o.modell, e);
  const grenze = Math.min(2, 0.15 * G.laenge(f));
  const enden = e.art === "linie" ? [e.p[0], e.p[1]] : e.art === "bogen" ? [e.p[1], e.p[2]] : [];
  let best: { n: number; d: number } | null = null;
  for (const n of enden) {
    const d = G.abstand(punktLage(o.modell, n), q);
    if (d <= grenze && (!best || d < best.d)) best = { n, d };
  }
  return best ? { art: "punkt", n: best.n } : { art: "element", n: e.n, e };
}
// Ein Teil für einen Slot der manuellen Bedingung
function slotTeil(o: SkizzenObjekt, p: Punkt, s: Slot): number | string {
  const t = teilAn(o, p);
  if (!t) return tr("Ein Teil dieser Skizze anklicken");
  if (s === "p") {
    if (t.art === "punkt") return t.n;
    if (t.e.art !== "linie") return t.e.p[0]; // Kreis/Bogen: sein Mittelpunkt
    const q = uvAus(o, p);
    const [a, b] = t.e.p;
    return G.abstand(punktLage(o.modell, a), q) <= G.abstand(punktLage(o.modell, b), q) ? a : b;
  }
  // Element verlangt: ein Klick nahe dem Endpunkt meint trotzdem das Element
  const n = t.art === "element" ? t.n : p.tag!;
  const e = elementVon(o.modell, n);
  if (!e) return tr("Ein Element anklicken");
  if (s === "l" && e.art !== "linie") return tr("Eine Linie anklicken");
  if (s === "r" && e.art === "linie") return tr("Einen Kreis oder Bogen anklicken");
  return n;
}
const SLOT_TEXT: Record<Slot, string> = { p: tr("Punkt"), l: tr("Linie"), r: tr("Kreis/Bogen"), k: tr("Linie, Kreis oder Bogen") };

// ── Bedingung von Hand ─────────────────────────────────────────────────────────────────────────────────────
// Passende Arten zu schon gewählten Elementen (Vorschlag in der Wahl)
export function passendeArten(m: SkizzenModell, ns: readonly number[]): BedingungsArt[] {
  const els = ns.map((n) => elementVon(m, n));
  if (!els.length || els.some((e) => !e)) return [];
  const linien = els.filter((e) => e!.art === "linie").length, rund = els.length - linien;
  if (els.length === 1) return linien ? ["waagrecht", "senkrecht"] : [];
  if (els.length === 2 && linien === 2) return ["parallel", "rechtwinklig", "gleich", "kollinear"];
  if (els.length === 2 && rund === 2) return ["konzentrisch", "gleich", "tangential"];
  if (els.length === 2) return ["tangential"];
  return [];
}

async function bedingungBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Bedingungen"));
  const id = o0.id;
  const par = k.parameter as { art?: string } | undefined;
  let art = (BEDINGUNG_TASTEN.some(([a]) => a === par?.art) ? par!.art : undefined) as BedingungsArt | undefined;
  const z0 = k.zustand();
  const vorgewaehlt = z0.auswahl.teile.filter((t) => t.objekt === id && t.art === "element").map((t) => t.tag);
  const vorschlag = passendeArten(o0.modell, vorgewaehlt);
  const gruppe = (): WahlGruppe => ({
    id: "art",
    name: tr("Art"),
    optionen: BEDINGUNG_TASTEN.map(([a, taste]) => ({ wert: a, name: BEDINGUNG_NAMEN[a], taste, an: art === a, ...(vorschlag.includes(a) && { hinweis: tr("passt zur Auswahl") }) })),
  });
  let refs: number[] = [];
  let angelegt = 0;
  const anlegen = (): boolean => {
    const o = jetztVon(k, id)!;
    const r = bedingungAnlegen(o.modell, art!, refs);
    const name = BEDINGUNG_NAMEN[art!];
    refs = [];
    if (!r.ok) {
      warnen(id, r.beteiligte);
      k.ablehnen(r.fehler);
      return false;
    }
    setzen(k, o, r.modell, tr`Bedingung ‚${name}‘`, [r.n]);
    angelegt++;
    return true;
  };
  // Vorgewählte Elemente passen zur Art: gleich anlegen
  const vorab = (): boolean => {
    const slots = art ? BEDINGUNG_SLOTS[art] : undefined;
    const o = jetztVon(k, id)!;
    // Punkt-Slots nur per Fern (der Nutzer klickt Punkte wie bisher an)
    if (!slots || slots.length !== vorgewaehlt.length || (slots.includes("p") && k.quelle === "nutzer")) return false;
    if (!vorgewaehlt.every((n, i) => slotPasst(o.modell, n, slots[i]))) return false;
    refs = [...vorgewaehlt];
    const ok = anlegen();
    vorgewaehlt.length = 0;
    return ok;
  };
  // Per Fern mit Art und passenden Teilen: genau diese eine Bedingung – sonst geht es mit Klicks weiter
  if (vorab() && k.quelle !== "nutzer") return;
  for (;;) {
    const slots = art ? BEDINGUNG_SLOTS[art]! : null;
    const o = jetztVon(k, id);
    if (!o) return;
    const r = await k.frage({
      hinweis: !slots ? tr("Art wählen (h v p r t g o m s f k l)") : tr`${BEDINGUNG_NAMEN[art!]}: ${SLOT_TEXT[slots[refs.length]]} anklicken${slots.length > 1 ? tr` (${refs.length + 1} von ${slots.length})` : ""} – Enter beendet`,
      punkt: !!slots,
      felder: [],
      fertigErlaubt: true,
      zeichenEbene: o.ebene,
      fang: [],
      gruppen: [gruppe()],
    });
    if (r.art === "fertig") break;
    if (r.art === "wahl") {
      if (r.gruppe === "art" && BEDINGUNG_SLOTS[r.wert as BedingungsArt]) {
        art = r.wert as BedingungsArt;
        refs = [];
        vorab();
      }
      continue;
    }
    if (r.art !== "punkt" || !slots) continue;
    const t = slotTeil(o, r.punkt, slots[refs.length]);
    if (typeof t === "string") {
      k.ablehnen(t);
      continue;
    }
    if (refs.includes(t)) {
      k.ablehnen(tr("Schon gewählt – ein anderes Teil anklicken"));
      continue;
    }
    refs.push(t);
    if (refs.length < slots.length) continue;
    if (art === "tangential" && refs.every((n) => elementVon(o.modell, n)?.art === "linie")) {
      refs = [];
      k.ablehnen(tr("Tangential braucht einen Kreis oder Bogen"));
      continue;
    }
    anlegen();
  }
  if (!angelegt && k.quelle !== "nutzer") throw fehler(tr("Keine Bedingung angelegt"));
}
function slotPasst(m: SkizzenModell, n: number, s: Slot): boolean {
  if (s === "p") return m.punkte.some((x) => x.n === n); // Punkt-Slots nehmen vorgewählte Skizzenpunkte
  const e = elementVon(m, n);
  if (!e) return false;
  return s === "k" || (s === "l" ? e.art === "linie" : e.art !== "linie");
}

// ── Maße ─────────────────────────────────────────────────────────────────────────────────────────────────
// Welches Maß ergibt sich aus den angeklickten Teilen und der Platzierung?
export function massVorschlag(m: SkizzenModell, a: Teil, b: Teil | null, lage: UV, rundArt?: "radius" | "durchmesser"): { art: MassArt; refs: number[]; extra?: Partial<SkMass> } | string {
  if (!b) {
    if (a.art === "punkt") return tr("Ein zweites Teil anklicken");
    if (a.e.art === "linie") return { art: "laenge", refs: [a.n] };
    return { art: rundArt ?? (a.e.art === "kreis" ? "durchmesser" : "radius"), refs: [a.n] };
  }
  if (a.art === "punkt" && b.art === "punkt") {
    const p = punktLage(m, a.n), q = punktLage(m, b.n);
    const innenU = lage[0] > Math.min(p[0], q[0]) && lage[0] < Math.max(p[0], q[0]);
    const innenV = lage[1] > Math.min(p[1], q[1]) && lage[1] < Math.max(p[1], q[1]);
    // wie Fusion: über/unter den Punkten → waagrecht, links/rechts → senkrecht, dazwischen → schräg
    const art: MassArt = innenU && !innenV && Math.abs(q[1] - p[1]) > 1e-9 ? "abstandX" : innenV && !innenU && Math.abs(q[0] - p[0]) > 1e-9 ? "abstandY" : "abstand";
    return { art, refs: [a.n, b.n] };
  }
  const linie = (t: Teil) => t.art === "element" && t.e.art === "linie";
  if (a.art === "punkt" && linie(b)) return { art: "abstand", refs: [a.n, b.n] };
  if (b.art === "punkt" && linie(a)) return { art: "abstand", refs: [b.n, a.n] };
  if (a.art === "element" && b.art === "element" && a.e.art === "linie" && b.e.art === "linie") {
    const f1 = formVon(m, a.e) as G.Linie, f2 = formVon(m, b.e) as G.Linie;
    const d1: G.P2 = [f1.b[0] - f1.a[0], f1.b[1] - f1.a[1]], d2: G.P2 = [f2.b[0] - f2.a[0], f2.b[1] - f2.a[1]];
    const kreuz = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(kreuz) <= 1e-9 * Math.hypot(...d1) * Math.hypot(...d2)) return { art: "abstand", refs: [a.e.p[0], b.n] };
    return winkelVorschlag(a.n, b.n, f1, f2, d1, d2, lage);
  }
  return tr("Diese Teile lassen sich nicht bemaßen (Punkt, Linie, Kreis/Bogen)");
}
// Winkel zweier Linien: der Quadrant (Strahlenpaar) um den Schnittpunkt, in dem die Maus liegt. Der Löser misst
// gegen den Uhrzeigersinn von a nach b (flip: von −a); gewählt wird die Fassung mit 0 < w < 180.
function winkelVorschlag(na: number, nb: number, f1: G.Linie, f2: G.Linie, d1: G.P2, d2: G.P2, lage: UV): { art: MassArt; refs: number[]; extra?: Partial<SkMass> } {
  const kreuz = d1[0] * d2[1] - d1[1] * d2[0];
  const w0 = f1.a, v: G.P2 = [f2.a[0] - w0[0], f2.a[1] - w0[1]];
  const t = (v[0] * d2[1] - v[1] * d2[0]) / kreuz;
  const x: G.P2 = [w0[0] + d1[0] * t, w0[1] + d1[1] * t]; // Schnittpunkt
  const u: G.P2 = [lage[0] - x[0], lage[1] - x[1]];
  const cr = (a: G.P2, b: G.P2) => a[0] * b[1] - a[1] * b[0];
  // Strahlen r1 = s1·d1, r2 = s2·d2 so, dass u zwischen ihnen liegt (Winkel < 180°)
  let wahl = { s1: 1, s2: 1 };
  for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
    const r1: G.P2 = [d1[0] * s1, d1[1] * s1], r2: G.P2 = [d2[0] * s2, d2[1] * s2];
    const c = cr(r1, r2);
    if ((c > 0 && cr(r1, u) >= 0 && cr(u, r2) >= 0) || (c < 0 && cr(r2, u) >= 0 && cr(u, r1) >= 0)) wahl = { s1, s2 };
  }
  const r1: G.P2 = [d1[0] * wahl.s1, d1[1] * wahl.s1], r2: G.P2 = [d2[0] * wahl.s2, d2[1] * wahl.s2];
  // CCW von r1 nach r2 < 180 → (a, b) mit flip, wenn r1 = −d1; sonst (b, a)
  if (cr(r1, r2) > 0) return { art: "winkel", refs: [na, nb], ...(wahl.s1 !== wahl.s2 && { extra: { gegenrichtung: true } }) };
  return { art: "winkel", refs: [nb, na], ...(wahl.s1 !== wahl.s2 && { extra: { gegenrichtung: true } }) };
}

// messen.mass ist ein Befehl für beide Welten: in einer Skizze (offen, oder per Fern eine gewählte Skizze bzw.
// ein gewähltes Element) bemaßt er die Skizze, sonst ist es das Körpermaß (werkzeuge/koerpermass.ts).
async function massBefehl(k: Kontext) {
  const p = (k.parameter ?? {}) as { id?: string; teile?: Teilauswahl[] };
  const o0 = p.id || (p.teile && !p.teile.some((t) => t.art === "element")) ? undefined : skizzeZurHand(k);
  if (!o0) return koerperMessen(k);
  // Ein Maß ändert die Skizze; gemessen wird in einer gesperrten mit „Abstand messen“ (m)
  if (o0.gesperrt) throw Object.assign(new Error(tr`${sperrText(o0)} – messen mit „Abstand messen“ (m)`), { code: "verboten" });
  const id = o0.id;
  let angelegt = 0;
  // Per Fern vorgewählt (ein oder zwei Teile): ein Maß, platziert neben den Teilen, dann nur der Wert
  const vor = k.quelle === "nutzer" ? [] : vorgewaehlteNummern(k, id);
  if (vor.length > 2) throw fehler(tr("Ein Maß nimmt ein oder zwei Teile einer Skizze"));
  // Ein vorgewähltes Maß: nur den Wert ändern (wie Doppelklick auf die Zahl)
  const vorhanden = vor.length === 1 ? o0.modell.masse.find((x) => x.n === vor[0]) : undefined;
  if (vorhanden) {
    const r = await k.frage({ hinweis: tr`${MASS_NAMEN[vorhanden.art]}: neuer Wert`, punkt: false, felder: [{ name: MASS_NAMEN[vorhanden.art], einheit: vorhanden.art === "winkel" ? "°" : "mm", wert: vorhanden.wert }], fertigErlaubt: false });
    const wert = r.art === "werte" ? r.werte[0] : undefined;
    if (wert === undefined || wert === null) throw fehler(tr("Wert fehlt"));
    const e = massAendern(o0.modell, vorhanden.n, wert);
    if (!e.ok) {
      warnen(id, e.beteiligte);
      throw fehler(e.fehler);
    }
    const einheit = vorhanden.art === "winkel" ? "°" : " mm";
    return setzen(k, o0, e.modell, tr`Maß ${zahlText(vorhanden.wert)} → ${zahlText(wert)}${einheit}`, [vorhanden.n]);
  }
  let vorab: { a: Teil; b: Teil | null; lage: UV } | null = null;
  if (vor.length) {
    const [a, b] = vor.map((n) => teilVon(o0, n));
    if (!a || (vor.length === 2 && !b)) throw fehler(tr("Die gewählten Teile gibt es in der Skizze nicht"));
    vorab = { a, b: b ?? null, lage: massLage(o0, a, b ?? null) };
  }
  for (;;) {
    const o = jetztVon(k, id);
    if (!o) return;
    let a: Teil | null;
    let b: Teil | null = null;
    let lage: UV | null = null;
    let rundArt: "radius" | "durchmesser" | undefined;
    if (vorab) {
      ({ a, b, lage } = vorab);
    } else {
      const r1 = await k.frage({ hinweis: tr("Linie, Kreis, Bogen oder Punkt anklicken – Enter beendet"), punkt: true, felder: [], fertigErlaubt: true, zeichenEbene: o.ebene, fang: [] });
      if (r1.art === "fertig") break;
      if (r1.art !== "punkt") continue;
      a = teilAn(o, r1.punkt);
      if (!a) {
        k.ablehnen(tr("Ein Teil dieser Skizze anklicken"));
        continue;
      }
      // zweites Teil oder Platzierung
      for (;;) {
        const r = await k.frage({ hinweis: b ? tr("Maß platzieren") : tr("Zweites Teil anklicken – oder das Maß platzieren"), punkt: true, felder: [], fertigErlaubt: false, zeichenEbene: o.ebene, fang: [] });
        if (r.art !== "punkt") continue;
        const t: Teil | null = b ? null : teilAn(o, r.punkt);
        // dasselbe Teil oder ein Endpunkt der eigenen Linie/des eigenen Bogens: das ist die Platzierung
        const eigen = !!t && ((t.art === a.art && t.n === a.n) || (a.art === "element" && t.art === "punkt" && a.e.p.includes(t.n)));
        if (t && !eigen) {
          b = t;
          continue;
        }
        lage = uvAus(o, r.punkt);
        break;
      }
    }
    // Wert: Istwert vorbelegt; Tab (Wahl) wechselt Radius/Durchmesser
    for (;;) {
      const v = massVorschlag(o.modell, a, b, lage!, rundArt);
      if (typeof v === "string") {
        if (vorab) throw fehler(v);
        k.ablehnen(v);
        break;
      }
      const ist = istwert(o.modell, v.art, v.refs, v.extra);
      const rund = v.art === "radius" || v.art === "durchmesser";
      const r = await k.frage({
        hinweis: tr`${MASS_NAMEN[v.art]}: Wert tippen, Enter übernimmt${rund ? tr(" – Tab: Radius/Durchmesser") : ""}`,
        punkt: false,
        felder: [{ name: MASS_NAMEN[v.art], einheit: v.art === "winkel" ? "°" : "mm", ...(ist !== null && { wert: Math.round(ist * 1000) / 1000 }) }],
        fertigErlaubt: true,
        ...(rund && { gruppen: [{ id: "rund", name: tr("Maß"), taste: "Tab", optionen: [{ wert: "durchmesser", name: tr("Durchmesser"), an: v.art === "durchmesser" }, { wert: "radius", name: tr("Radius"), an: v.art === "radius" }] }] }),
      });
      if (r.art === "wahl") {
        if (r.gruppe === "rund") rundArt = r.wert === "radius" ? "radius" : r.wert === "durchmesser" ? "durchmesser" : v.art === "radius" ? "durchmesser" : "radius";
        continue;
      }
      const wert = r.art === "werte" && r.werte[0] !== undefined ? r.werte[0] : undefined;
      const jetzt = jetztVon(k, id)!;
      const e = massAnlegen(jetzt.modell, v.art, v.refs, wert, lage!, v.extra);
      if (!e.ok) {
        warnen(id, e.beteiligte);
        if (vorab) throw fehler(e.fehler);
        k.ablehnen(e.fehler);
        break;
      }
      const x = e.modell.masse.find((y) => y.n === e.n)!;
      setzen(k, jetzt, e.modell, tr`Maß ${zahlText(x.wert)}${v.art === "winkel" ? "°" : " mm"}${e.getrieben ? " (getrieben)" : ""}`, [e.n]);
      if (e.getrieben) meldung.value = { text: tr`Würde überbestimmen – getriebenes Maß (${zahlText(x.wert)})`, art: "info" };
      angelegt++;
      break;
    }
    if (vorab) return;
  }
  if (!angelegt && k.quelle !== "nutzer") throw fehler(tr("Kein Maß angelegt"));
}
// Platzierung eines vorgewählten Maßes: neben der Linie, außen am Kreis, zwischen zwei Teilen (Winkel: im Winkel
// zwischen den Linienmitten, Punkte: seitlich der Verbindung – waagrecht/senkrecht ausgerichtete Punkte ergeben so
// ein waagrechtes bzw. senkrechtes Maß)
function massLage(o: SkizzenObjekt, a: Teil, b: Teil | null): UV {
  const mitte = (t: Teil): G.P2 => {
    if (t.art === "punkt") return punktLage(o.modell, t.n);
    const f = formVon(o.modell, t.e);
    return f.art === "kreis" ? f.m : G.punktBei(f, 0.5);
  };
  const seitlich = (p: G.P2, q: G.P2, d = 8): UV => {
    const l = G.abstand(p, q) || 1;
    return [(p[0] + q[0]) / 2 - ((q[1] - p[1]) / l) * d, (p[1] + q[1]) / 2 + ((q[0] - p[0]) / l) * d];
  };
  if (!b) {
    if (a.art === "element") {
      const f = formVon(o.modell, a.e);
      if (f.art === "linie") return seitlich(f.a, f.b);
      return [f.m[0] + f.r + 5, f.m[1] + 5];
    }
    return mitte(a);
  }
  if (a.art === "punkt" && b.art === "punkt") return seitlich(mitte(a), mitte(b));
  const p = mitte(a), q = mitte(b);
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
}

// messen.abstand in einer Skizze: ein oder zwei Teile messen wie ein Maß, ohne es anzulegen; „a“ (als Maß
// behalten) legt es danach mit dem Istwert an – treibend, oder getrieben, wenn es überbestimmen würde
export interface SkizzenMessung {
  art: MassArt;
  refs: number[];
  extra?: Partial<SkMass>;
  lage: UV;
  wert: number; // mm bzw. Grad (0 < w < 180)
}
export function skizzenMessung(o: SkizzenObjekt, a: Teil, b: Teil | null): SkizzenMessung | string {
  const lage = massLage(o, a, b);
  const v0 = massVorschlag(o.modell, a, b, lage);
  if (typeof v0 === "string") return v0;
  // Messen hat keine Mausseite: zwei Punkte meinen den echten (schrägen) Abstand, nicht waagrecht/senkrecht nach der
  // künstlichen Lage neben der Verbindung
  const v = a.art === "punkt" && b?.art === "punkt" ? { ...v0, art: "abstand" as MassArt } : v0;
  const ist = istwert(o.modell, v.art, v.refs, v.extra);
  if (ist === null) return tr("Das lässt sich nicht messen");
  return { ...v, lage, wert: v.art === "winkel" && ist >= 180 ? ist - 180 : ist };
}
export function skizzenMassBehalten(k: Kontext, o0: SkizzenObjekt, m: SkizzenMessung): string {
  // der Stand von jetzt (nicht der der Messung): inzwischen gesperrt bzw. gelöscht → ablehnen
  const o = jetztVon(k, o0.id);
  if (!o) throw fehler(tr("Die Skizze gibt es nicht mehr"));
  aenderbar(o);
  const e = massAnlegen(o.modell, m.art, m.refs, undefined, m.lage, m.extra);
  if (!e.ok) {
    warnen(o.id, e.beteiligte);
    throw fehler(e.fehler);
  }
  const x = e.modell.masse.find((y) => y.n === e.n)!;
  const text = tr`Maß ${zahlText(x.wert)}${m.art === "winkel" ? "°" : " mm"}${e.getrieben ? " (getrieben)" : ""}`;
  setzen(k, o, e.modell, text, [e.n]);
  return text;
}

// Oberfläche: Maß ändern (Doppelklick auf die Zahl), getrieben umschalten, Regel löschen (× bzw. Eigenschaften)
async function massAendernBefehl(k: Kontext) {
  const p = k.parameter as { skizze?: string; n?: number; wert?: number; formel?: string | null } | undefined;
  const o = p?.skizze ? jetztVon(k, p.skizze) : undefined;
  if (!o || p?.n === undefined || p.wert === undefined) throw fehler(tr("Maß fehlt"));
  aenderbar(o);
  const alt = o.modell.masse.find((x) => x.n === p.n);
  if (!alt) throw fehler(tr("Maß fehlt"));
  const r = massAendern(o.modell, p.n, p.wert, p.formel);
  if (!r.ok) {
    warnen(o.id, r.beteiligte);
    throw fehler(r.fehler);
  }
  const e = alt.art === "winkel" ? "°" : " mm";
  setzen(k, o, r.modell, tr`Maß ${zahlText(alt.wert)} → ${zahlText(p.wert)}${e}`, [p.n]);
}
async function getriebenBefehl(k: Kontext) {
  // {skizze, n} aus den Eigenschaften; sonst ein gewähltes Maß (Suche, per Fern parameter {mass})
  let p = k.parameter as { skizze?: string; n?: number } | undefined;
  if (!p?.skizze) {
    const z = k.zustand();
    const t = z.auswahl.teile.filter((x) => x.art === "element" && (z.szene.objekte.get(x.objekt) as SkizzenObjekt | undefined)?.modell?.masse.some((m) => m.n === x.tag));
    if (t.length > 1) throw fehler(tr("Genau ein Maß wählen"));
    if (t.length === 1) p = { skizze: t[0].objekt, n: t[0].tag };
  }
  const o = p?.skizze ? jetztVon(k, p.skizze) : undefined;
  if (!o || p?.n === undefined) throw fehler(tr("Erst ein Skizzenmaß wählen"));
  aenderbar(o);
  const r = getriebenUmschalten(o.modell, p.n);
  if (!r.ok) throw fehler(r.fehler);
  setzen(k, o, r.modell, r.getrieben ? tr("Maß getrieben") : tr("Maß treibend"), [p.n]);
}
async function regelLoeschenBefehl(k: Kontext) {
  const p = k.parameter as { skizze?: string; n?: number[] | number } | undefined;
  const o = p?.skizze ? jetztVon(k, p.skizze) : undefined;
  const ns = p?.n === undefined ? [] : Array.isArray(p.n) ? p.n : [p.n];
  if (!o || !ns.length) throw fehler(tr("Bedingung fehlt"));
  aenderbar(o);
  const masse = ns.filter((n) => o.modell.masse.some((x) => x.n === n)).length;
  setzen(k, o, regelnLoeschen(o.modell, ns), ns.length > 1 ? tr`${ns.length} Bedingungen gelöscht` : masse ? tr("Maß gelöscht") : tr("Bedingung gelöscht"));
}

// Vorschläge bestätigen (n fehlt = alle der Skizze) oder mit `verwerfen` löschen
async function vorschlagBefehl(k: Kontext) {
  const p = k.parameter as { skizze?: string; n?: number[] | number; verwerfen?: boolean } | undefined;
  const o = p?.skizze ? jetztVon(k, p.skizze) : undefined;
  if (!o) throw fehler(tr("Skizze fehlt"));
  aenderbar(o);
  const ns = p?.n === undefined ? [] : Array.isArray(p.n) ? p.n : [p.n];
  if (p?.verwerfen) {
    const weg = (ns.length ? o.modell.bedingungen.filter((b) => ns.includes(b.n)) : o.modell.bedingungen).filter((b) => b.vorschlag).map((b) => b.n);
    if (!weg.length) throw fehler(tr("Kein Vorschlag gewählt"));
    return setzen(k, o, regelnLoeschen(o.modell, weg), weg.length === 1 ? tr("Vorschlag verworfen") : tr`${weg.length} Vorschläge verworfen`);
  }
  const r = vorschlaegeAnnehmen(o.modell, ns);
  if (!r.ok) throw fehler(r.fehler);
  setzen(k, o, r.modell, r.anzahl === 1 ? tr("Vorschlag übernommen") : tr`${r.anzahl} Vorschläge übernommen`);
}

// ── Ecken ────────────────────────────────────────────────────────────────────────────────────────────────
async function eckeBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Ecken"));
  const id = o0.id;
  const par = k.parameter as { art?: string; wert?: number; wert2?: number } | undefined;
  let art: "rundung" | "fase" = par?.art === "fase" ? "fase" : "rundung";
  let wert = par?.wert && par.wert > 0 ? par.wert : 5;
  let wert2: number | undefined = par?.wert2 && par.wert2 > 0 ? par.wert2 : undefined; // Fase: zweiter Schenkel (sonst gleich)
  const faseText = () => tr`Fase ${zahlText(wert)}${wert2 !== undefined && wert2 !== wert ? ` × ${zahlText(wert2)}` : ""}`;
  let erste: number | undefined; // erste Rundung dieses Laufs (die weiteren werden „gleich“)
  // Die erste ist nur ein Bogen mit eigenem Radius-Maß: eine Ecke am Versatz-Ziel (skizze/ecken.ts) hängt an ihrer Quelle
  // (dort ein anderer Radius) – „gleich“ zu ihr gäbe der nächsten Ecke den Radius der Quelle
  const ersteMerken = (e: { modell: SkizzenModell; bogen?: number }) => {
    if (art === "rundung" && erste === undefined && e.bogen !== undefined && e.modell.masse.some((x) => x.art === "radius" && x.refs[0] === e.bogen)) erste = e.bogen;
  };
  let ecken = 0;
  const gruppe = (): WahlGruppe => ({ id: "art", name: tr("Ecke"), taste: "Tab", optionen: [{ wert: "rundung", name: tr("Rundung"), an: art === "rundung" }, { wert: "fase", name: tr("Fase"), an: art === "fase" }] });
  // Per Fern vorgewählte Eckpunkte: alle in einem Lauf, dann fertig; die erste Rundung trägt das Radius-Maß
  const vor = k.quelle === "nutzer" ? [] : vorgewaehlteNummern(k, id).filter((n) => o0.modell.punkte.some((x) => x.n === n));
  for (const punkt of vor) {
    const o = jetztVon(k, id)!;
    const e = art === "rundung" ? eckeRunden(o.modell, punkt, wert, erste) : eckeFasen(o.modell, punkt, wert, wert2);
    if ("fehler" in e) throw fehler(tr`Punkt ${punkt}: ${e.fehler}`);
    ersteMerken(e);
    setzen(k, o, e.modell, art === "rundung" ? tr`Ecke R ${zahlText(wert)}` : faseText(), e.bogen !== undefined ? [e.bogen] : []);
    if (e.hinweis) meldung.value = { text: e.hinweis, art: "info" };
    ecken++;
  }
  if (vor.length) return;
  for (;;) {
    const o = jetztVon(k, id);
    if (!o) return;
    const r = await k.frage({
      hinweis: tr`${art === "rundung" ? tr`Rundung R ${zahlText(wert)}` : faseText()}: Ecke anklicken (Punkt zwischen zwei Linien/Bögen${art === "fase" ? tr("; der angeklickte Schenkel bekommt den ersten Wert") : ""}) – Wert tippen, Enter beendet`,
      punkt: true,
      // ohne Vorgabe im Feld (sonst wäre Enter mit demselben Wert „fertig“, Gleichheitsregel); der Wert steht als Platzhalter
      felder:
        art === "rundung"
          ? [{ id: "Radius", name: tr("Radius"), einheit: "mm", platzhalter: zahlText(wert) }]
          : [
              { id: "Schenkel", name: tr("Schenkel"), einheit: "mm", platzhalter: zahlText(wert) },
              { name: "Schenkel 2", einheit: "mm", platzhalter: zahlText(wert2 ?? wert) },
            ],
      fertigErlaubt: true,
      zeichenEbene: o.ebene,
      fang: [],
      gruppen: [gruppe()],
    });
    if (r.art === "fertig") break;
    if (r.art === "wahl") {
      if (r.gruppe === "art") art = r.wert === "fase" ? "fase" : r.wert === "rundung" ? "rundung" : art === "fase" ? "rundung" : "fase";
      erste = undefined;
      continue;
    }
    if (r.art === "werte") {
      const [w1, w2] = r.werte;
      if ((w1 !== undefined && !(w1 > 0)) || (w2 !== undefined && !(w2 > 0)) || (w1 === undefined && w2 === undefined)) k.ablehnen(tr("Der Wert muss größer als 0 sein"));
      else {
        if (w1 !== undefined) (wert = w1), (erste = undefined);
        // ein neuer erster Schenkel ohne zweiten: wieder gleich lang
        wert2 = w2 !== undefined ? w2 : w1 !== undefined ? undefined : wert2;
      }
      continue;
    }
    if (r.art !== "punkt") continue;
    const t = teilAn(o, r.punkt);
    const punkt = t?.art === "punkt" ? t.n : t ? eckeAm(o.modell, t.n, uvAus(o, r.punkt)) : null;
    if (punkt === null) {
      k.ablehnen(tr("keine Ecke"));
      continue;
    }
    // Fase: der angeklickte Schenkel (auch nahe der Ecke, wo der Klick den Eckpunkt trifft) bekommt den ersten Wert
    const angeklickt = r.punkt.objekt === o.id && r.punkt.tag !== undefined && elementVon(o.modell, r.punkt.tag) ? r.punkt.tag : undefined;
    // Erst der Löser; er kann es noch nicht → Formwerk baut die Ecke (skizze/ecken.ts)
    const l = eckeLoeser(o.modell, punkt, art === "rundung" ? { radius: wert } : { fase: wert });
    if (l && "fehler" in l && typeof l.fehler === "string") {
      k.ablehnen(l.fehler);
      continue;
    }
    const e = art === "rundung" ? eckeRunden(o.modell, punkt, wert, erste) : eckeFasen(o.modell, punkt, wert, wert2, angeklickt);
    if ("fehler" in e) {
      k.ablehnen(e.fehler);
      continue;
    }
    ersteMerken(e);
    setzen(k, o, e.modell, art === "rundung" ? tr`Ecke R ${zahlText(wert)}` : faseText(), e.bogen !== undefined ? [e.bogen] : []);
    const hinweise = [...(e.hinweis ? [e.hinweis] : []), ...(e.entfernt ? [tr`${e.entfernt} Bedingung${e.entfernt === 1 ? "" : "en"} entfernt`] : [])];
    if (hinweise.length) meldung.value = { text: hinweise.join(" · "), art: "info" };
    ecken++;
  }
  if (!ecken && k.quelle !== "nutzer") throw fehler(tr("Keine Ecke angelegt"));
}

// ── Versatz ──────────────────────────────────────────────────────────────────────────────────────────────
// Die Seite, deren Versatz näher an der Maus liegt – gemessen an den Kurven selbst, nicht an ihren Definitionspunkten
// (ein Kreis hat nur den Mittelpunkt, der für beide Seiten gleich ist)
export function versatzSeiteAn(m: SkizzenModell, kette: readonly number[], d: number, q: UV): 1 | -1 {
  const naehe = (vz: 1 | -1) => {
    const x = versatzRechnen(m, kette, vz * d);
    if (!x || "fehler" in x) return Infinity;
    return Math.min(...x.formen.map((f) => G.naechster(versatzForm2(f), q).abstand));
  };
  return naehe(1) <= naehe(-1) ? 1 : -1;
}
function versatzForm2(f: VersatzForm): G.Form2 {
  if (f.art === "linie") return { art: "linie", a: f.p[0], b: f.p[1] };
  if (f.art === "kreis") return { art: "kreis", m: f.p[0], r: f.r ?? 0 };
  return { art: "bogen", m: f.p[0], r: G.abstand(f.p[0], f.p[1]), a: f.p[1], b: f.p[2] };
}

async function versatzBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Kurvenversatz"));
  const id = o0.id;
  const z0 = k.zustand();
  let start = z0.auswahl.teile.find((t) => t.objekt === id && t.art === "element" && elementVon(o0.modell, t.tag))?.tag;
  while (start === undefined) {
    const r = await k.frage({ hinweis: tr("Element der Kette anklicken"), punkt: true, felder: [], fertigErlaubt: false, zeichenEbene: o0.ebene, fang: [] });
    if (r.art !== "punkt") continue;
    if (r.punkt.objekt === id && r.punkt.tag !== undefined && elementVon(o0.modell, r.punkt.tag)) start = r.punkt.tag;
    else k.ablehnen(tr("Ein Element dieser Skizze anklicken"));
  }
  const kette = ketteAb(o0.modell, start);
  if (!kette) throw fehler(tr("Ein Skizzenelement wählen"));
  let seite: "aussen" | "innen" = "aussen";
  let d = 2;
  for (;;) {
    const o = jetztVon(k, id)!;
    const r = await k.frage({
      hinweis: tr`Abstand tippen oder die Seite mit der Maus zeigen (${kette.kette.length} Element${kette.kette.length === 1 ? "" : "e"}) – Tab dreht die Seite`,
      punkt: true,
      felder: [{ id: "Abstand", name: tr("Abstand"), einheit: "mm", wert: d }],
      fertigErlaubt: true,
      zeichenEbene: o.ebene,
      fang: [],
      gruppen: [{ id: "seite", name: tr("Seite"), taste: "Tab", optionen: [{ wert: "aussen", name: tr("außen"), an: seite === "aussen" }, { wert: "innen", name: tr("innen"), an: seite === "innen" }] }],
    });
    if (r.art === "wahl") {
      if (r.gruppe === "seite") seite = r.wert === "innen" ? "innen" : r.wert === "aussen" ? "aussen" : seite === "innen" ? "aussen" : "innen";
      continue;
    }
    if (r.art === "punkt") {
      // Seite und Abstand aus der Mauslage: Abstand zur Kette, die Seite, deren Versatz näher liegt
      const q = uvAus(o, r.punkt);
      const ab = Math.min(...kette.kette.map((n) => G.naechster(formVon(o.modell, elementVon(o.modell, n)!), q).abstand));
      if (!(ab > 1e-6)) continue;
      d = Math.round(ab * 10) / 10 || ab;
      const vz = versatzSeiteAn(o.modell, kette.kette, d, q);
      const e = versatzAnlegen(o.modell, start, d, vz);
      if ("fehler" in e) {
        k.ablehnen(e.fehler);
        continue;
      }
      return setzen(k, o, e.modell, tr`Versatz ${zahlText(d)} mm`, e.ziele);
    }
    if (r.art === "werte" && r.werte[0] !== undefined) d = r.werte[0];
    else if (r.art !== "fertig") continue;
    const e = versatzAnlegen(o.modell, start, d, seite);
    if ("fehler" in e) {
      k.ablehnen(e.fehler);
      continue;
    }
    return setzen(k, o, e.modell, tr`Versatz ${zahlText(d)} mm`, e.ziele);
  }
}

// ── Konstruktionsgeometrie (Hilfslinie) ──────────────────────────────────────────────────────────────────
async function konstruktionBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Hilfslinie"));
  const id = o0.id;
  const par = k.parameter as { an?: boolean } | undefined;
  const vor = vorgewaehlteNummern(k, id).filter((n) => !!elementVon(o0.modell, n));
  if (vor.length) {
    const res = konstruktionUmschalten(o0.modell, vor, par?.an);
    return setzen(k, o0, res.modell, res.an ? tr("Als Hilfslinie") : tr("Als Profil"), res.geaendert);
  }
  if (k.quelle !== "nutzer") throw fehler(tr("Erst Elemente der Skizze wählen"));
  let schritte = 0;
  for (;;) {
    const o = jetztVon(k, id);
    if (!o) return;
    const r = await k.frage({
      hinweis: tr("Elemente der Skizze anklicken (umschalten), Enter beendet"),
      punkt: true,
      felder: [],
      fertigErlaubt: true,
      zeichenEbene: o.ebene,
      fang: [],
    });
    if (r.art === "fertig") return;
    if (r.art !== "punkt") continue;
    if (r.punkt.objekt !== id || r.punkt.tag === undefined || !elementVon(o.modell, r.punkt.tag)) {
      k.ablehnen(tr("Ein Element dieser Skizze anklicken"));
      continue;
    }
    const res = konstruktionUmschalten(o.modell, [r.punkt.tag], par?.an);
    setzen(k, o, res.modell, res.an ? tr("Als Hilfslinie") : tr("Als Profil"), res.geaendert, schritte > 0);
    schritte++;
  }
}

// ── Skizze spiegeln ──────────────────────────────────────────────────────────────────────────────────────
async function spiegelnBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Skizze spiegeln"));
  const id = o0.id;
  const par = k.parameter as { achse?: number } | undefined;
  let elemente = vorgewaehlteNummern(k, id).filter((n) => !!elementVon(o0.modell, n));
  if (!elemente.length) {
    if (k.quelle !== "nutzer") throw fehler(tr("Mindestens ein Element zum Spiegeln wählen"));
    const gewaehlt = new Set<number>();
    for (;;) {
      const o = jetztVon(k, id);
      if (!o) return;
      const r = await k.frage({
        hinweis: gewaehlt.size
          ? tr`${gewaehlt.size} Element${gewaehlt.size === 1 ? "" : "e"} gewählt – weitere anklicken oder Enter für Spiegelachse`
          : tr("Elemente zum Spiegeln anklicken, dann Enter"),
        punkt: true,
        felder: [],
        fertigErlaubt: gewaehlt.size > 0,
        zeichenEbene: o.ebene,
        fang: [],
      });
      if (r.art === "fertig") break;
      if (r.art !== "punkt") continue;
      if (r.punkt.objekt !== id || r.punkt.tag === undefined || !elementVon(o.modell, r.punkt.tag)) {
        k.ablehnen(tr("Ein Element dieser Skizze anklicken"));
        continue;
      }
      if (gewaehlt.has(r.punkt.tag)) gewaehlt.delete(r.punkt.tag);
      else gewaehlt.add(r.punkt.tag);
    }
    elemente = [...gewaehlt];
  }
  let achse = par?.achse;
  while (achse === undefined) {
    const o = jetztVon(k, id);
    if (!o) return;
    const r = await k.frage({
      hinweis: tr("Spiegelachse (Linie der Skizze) anklicken"),
      punkt: true,
      felder: [],
      fertigErlaubt: false,
      zeichenEbene: o.ebene,
      fang: [],
    });
    if (r.art !== "punkt") continue;
    const el = r.punkt.objekt === id && r.punkt.tag !== undefined ? elementVon(o.modell, r.punkt.tag) : undefined;
    if (!el || el.art !== "linie") {
      k.ablehnen(tr("Spiegelachse muss eine Linie dieser Skizze sein"));
      continue;
    }
    achse = el.n;
  }
  const o = jetztVon(k, id);
  if (!o) return;
  const res = spiegelnInSkizze(o.modell, elemente, achse);
  if ("fehler" in res) throw fehler(res.fehler);
  setzen(k, o, res.modell, tr("Skizze spiegeln"), res.elemente);
}

// ── 3D-Kanten / -Flächen in Skizze projizieren ───────────────────────────────────────────────────────────
async function projizierenBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Kanten projizieren"));
  const id = o0.id;
  const par = k.parameter as { teile?: Teilauswahl[]; konstruktion?: boolean } | undefined;
  let hilfs = !!par?.konstruktion;
  const projiziereTeile = async (o: SkizzenObjekt, ziele: readonly Teilauswahl[]) => {
    const z = k.zustand();
    const jeObjekt = new Map<string, Teilauswahl[]>();
    for (const t of ziele) {
      if (t.art !== "kante" && t.art !== "flaeche") continue;
      const liste = jeObjekt.get(t.objekt) ?? [];
      liste.push(t);
      jeObjekt.set(t.objekt, liste);
    }
    let modell = o.modell;
    const elemente: number[] = [];
    let uebersprungen = 0;
    for (const [objId, liste] of jeObjekt) {
      const obj = z.szene.objekte.get(objId);
      if (!obj || obj.art !== "koerper" || !obj.sichtbar) continue;
      const info = await k.kern.anfrage("info", { handle: obj.handle }, { signal: k.signal });
      const kanten = liste.flatMap((t) =>
        t.art === "kante" ? info.kanten.filter((x) => x.tag === t.tag) : flaechenKanten(info, t.tag),
      );
      if (!kanten.length) continue;
      const res = kantenProjizierenInSkizze(modell, o.ebene, kanten, obj.platzierung, { hilfs, fest: true });
      modell = res.modell;
      elemente.push(...res.elemente);
      uebersprungen += res.uebersprungen;
    }
    return { modell, elemente, uebersprungen };
  };

  const vor = par?.teile?.length
    ? par.teile
    : k.zustand().auswahl.teile.filter((t) => t.art === "kante" || t.art === "flaeche");
  if (vor.length) {
    const res = await projiziereTeile(o0, vor);
    if (!res.elemente.length) throw fehler(tr("Keine projizierbaren Kanten gefunden (nur gerade Kanten und parallele Kreise/Bögen)"));
    setzen(k, o0, res.modell, tr("Kanten projizieren"), res.elemente);
    if (res.uebersprungen) meldung.value = { text: tr`${res.uebersprungen} nicht projizierbare Kante${res.uebersprungen === 1 ? "" : "n"} übersprungen`, art: "info" };
    return;
  }

  let projiziert = 0;
  for (;;) {
    const o = jetztVon(k, id);
    if (!o) return;
    const r = await k.frage({
      hinweis: tr("Kante oder Fläche eines Körpers anklicken (k = Hilfslinie), Enter beendet"),
      punkt: true,
      felder: [],
      fertigErlaubt: true,
      fang: [],
      gruppen: [
        {
          id: "art",
          name: tr("Art"),
          taste: "k",
          optionen: [
            { wert: "profil", name: tr("Profil"), an: !hilfs },
            { wert: "konstruktion", name: tr("Hilfslinie"), an: hilfs },
          ],
        },
      ],
    });
    if (r.art === "wahl") {
      if (r.gruppe === "art") hilfs = r.wert === "konstruktion";
      continue;
    }
    if (r.art === "fertig") {
      if (!projiziert && k.quelle !== "nutzer") throw fehler(tr("Keine Kante projiziert"));
      return;
    }
    if (r.art !== "punkt") continue;
    const obj = r.punkt.objekt ? k.zustand().szene.objekte.get(r.punkt.objekt) : undefined;
    if (!obj || obj.art !== "koerper" || r.punkt.tag === undefined) {
      k.ablehnen(tr("Eine Kante oder Fläche eines Körpers anklicken"));
      continue;
    }
    const istKante = r.punkt.quelle?.art === "kante" || r.punkt.fang === "Kante" || (!r.punkt.normale && r.punkt.quelle?.art !== "flaeche");
    const res = await projiziereTeile(o, [{ objekt: obj.id, art: istKante ? "kante" : "flaeche", tag: r.punkt.tag }]);
    if (!res.elemente.length) {
      k.ablehnen(tr("Keine neuen projizierbaren Kanten gefunden"));
      continue;
    }
    setzen(k, o, res.modell, tr("Kanten projizieren"), res.elemente, projiziert > 0);
    projiziert += res.elemente.length;
    if (res.uebersprungen) meldung.value = { text: tr`${res.uebersprungen} nicht projizierbare Kante${res.uebersprungen === 1 ? "" : "n"} übersprungen`, art: "info" };
  }
}

// ── 2D-Skizzenmuster (Linear & Kreis) ────────────────────────────────────────────────────────────────────
async function musterSkizzeBefehl(k: Kontext) {
  const o0 = skizzeDes(k, tr("Skizzenmuster"));
  const id = o0.id;
  const par = k.parameter as
    | { art?: "linear" | "kreis"; anzahl?: number; abstandX?: number; abstandY?: number; anzahlY?: number; mitte?: [number, number]; winkel?: number }
    | undefined;
  let elemente = vorgewaehlteNummern(k, id).filter((n) => !!elementVon(o0.modell, n));
  if (!elemente.length) {
    if (k.quelle !== "nutzer") throw fehler(tr("Mindestens ein Element für das Muster wählen"));
    const gewaehlt = new Set<number>();
    for (;;) {
      const o = jetztVon(k, id);
      if (!o) return;
      const r = await k.frage({
        hinweis: gewaehlt.size
          ? tr`${gewaehlt.size} Element${gewaehlt.size === 1 ? "" : "e"} gewählt – weitere anklicken oder Enter`
          : tr("Elemente für das Muster anklicken, dann Enter"),
        punkt: true,
        felder: [],
        fertigErlaubt: gewaehlt.size > 0,
        zeichenEbene: o.ebene,
        fang: [],
      });
      if (r.art === "fertig") break;
      if (r.art !== "punkt") continue;
      if (r.punkt.objekt !== id || r.punkt.tag === undefined || !elementVon(o.modell, r.punkt.tag)) {
        k.ablehnen(tr("Ein Element dieser Skizze anklicken"));
        continue;
      }
      if (gewaehlt.has(r.punkt.tag)) gewaehlt.delete(r.punkt.tag);
      else gewaehlt.add(r.punkt.tag);
    }
    elemente = [...gewaehlt];
  }

  let art: "linear" | "kreis" = par?.art ?? "linear";
  let anzahl = par?.anzahl ?? (art === "kreis" ? 6 : 3);
  let abstandX = par?.abstandX ?? 15;
  let abstandY = par?.abstandY ?? 0;
  let anzahlY = par?.anzahlY ?? 1;
  let winkel = par?.winkel ?? 360;
  let mitte: UV = par?.mitte ?? [0, 0];

  const anwenden = (o: SkizzenObjekt) => {
    const res =
      art === "linear"
        ? musterLinearInSkizze(o.modell, elemente, { anzahlX: anzahl, abstandX, anzahlY, abstandY })
        : musterKreisInSkizze(o.modell, elemente, { mitte, anzahl, winkelGrad: winkel });
    if ("fehler" in res) return res;
    setzen(k, o, res.modell, art === "linear" ? tr("Skizzenmuster linear") : tr("Skizzenmuster Kreis"), res.elemente);
    return null;
  };

  if (par?.art) {
    const o = jetztVon(k, id);
    if (!o) return;
    const f = anwenden(o);
    if (f) throw fehler(f.fehler);
    return;
  }

  for (;;) {
    const o = jetztVon(k, id);
    if (!o) return;
    const gruppen: WahlGruppe[] = [
      {
        id: "art",
        name: tr("Art"),
        taste: "a",
        optionen: [
          { wert: "linear", name: tr("Linear"), an: art === "linear" },
          { wert: "kreis", name: tr("Kreis"), an: art === "kreis" },
        ],
      },
    ];
    const r = await k.frage(
      art === "linear"
        ? {
            hinweis: tr("Anzahl und Abstand X/Y tippen (a = Linear/Kreis), Enter übernimmt"),
            punkt: false,
            felder: [
              { id: "Anzahl", name: tr("Anzahl"), wert: anzahl, min: 2, max: 200, schritt: 1 },
              { id: "AbstandX", name: tr("Abstand X"), einheit: "mm", wert: abstandX },
              { id: "AbstandY", name: tr("Abstand Y"), einheit: "mm", wert: abstandY, leer: 0 },
            ],
            fertigErlaubt: true,
            gruppen,
          }
        : {
            hinweis: tr("Drehzentrum anklicken (Standard 0,0) und Anzahl/Winkel tippen (a = Linear/Kreis), Enter übernimmt"),
            punkt: true,
            felder: [
              { id: "Anzahl", name: tr("Anzahl"), wert: anzahl, min: 2, max: 200, schritt: 1 },
              { id: "Winkel", name: tr("Winkel"), einheit: "°", wert: winkel },
            ],
            fertigErlaubt: true,
            zeichenEbene: o.ebene,
            gruppen,
          },
    );
    if (r.art === "wahl") {
      if (r.gruppe === "art") {
        art = r.wert === "kreis" ? "kreis" : "linear";
        anzahl = art === "kreis" ? 6 : 3;
      }
      continue;
    }
    if (r.art === "punkt" && art === "kreis") {
      mitte = uvAus(o, r.punkt);
      continue;
    }
    if (r.art === "werte") {
      if (art === "linear") {
        anzahl = Math.round(r.werte[0] ?? anzahl);
        abstandX = r.werte[1] ?? abstandX;
        abstandY = r.werte[2] ?? abstandY;
      } else {
        anzahl = Math.round(r.werte[0] ?? anzahl);
        winkel = r.werte[1] ?? winkel;
      }
    } else if (r.art !== "fertig") continue;
    const f = anwenden(o);
    if (f) {
      k.ablehnen(f.fehler);
      continue;
    }
    return;
  }
}

let angemeldet = false;
export function skizzenWerkzeugeAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  koerpermassAnmelden(); // erst das Körpermaß, dann die Weiche darüber – unabhängig von der Reihenfolge der Anmeldungen
  ausfuehrungSetzen("skizze.bedingung", bedingungBefehl);
  ausfuehrungSetzen("messen.mass", massBefehl);
  ausfuehrungSetzen("skizze.massAendern", massAendernBefehl);
  ausfuehrungSetzen("skizze.getrieben", getriebenBefehl);
  ausfuehrungSetzen("skizze.regelLoeschen", regelLoeschenBefehl);
  ausfuehrungSetzen("skizze.vorschlag", vorschlagBefehl);
  ausfuehrungSetzen("kurven.ecke", eckeBefehl);
  ausfuehrungSetzen("kurven.versatz", versatzBefehl);
  ausfuehrungSetzen("skizze.konstruktion", konstruktionBefehl);
  ausfuehrungSetzen("skizze.spiegeln", spiegelnBefehl);
  ausfuehrungSetzen("skizze.projizieren", projizierenBefehl);
  ausfuehrungSetzen("skizze.muster", musterSkizzeBefehl);
}
