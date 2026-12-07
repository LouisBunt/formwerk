// Skizzen-Befehle: Bogen (a), Trimmen (x), In Skizze übernehmen, Skizze öffnen/fertig.
// Zeichnen in Skizzen machen Rechteck, Kreis und Polylinie (werkzeuge/grundwerkzeuge.ts) über skizze/modus.ts.
//
// - kurven.bogen: Wahlgruppe „Art“ (a schaltet weiter): 3-Punkt (Start, Ende, Punkt auf dem Bogen; Feld Radius, ⇧ =
//   großer Bogen), Mittelpunkt (Mitte, Start, Ende; der Drehsinn folgt der Maus, auch über 180°; Feld Winkel),
//   Tangential (Start an einem Linien- oder Bogenende der Skizze, Ende; Feld Radius). Ein Schritt je Bogen.
// - kurven.trimmen: nur im Skizzenmodus; der Zeiger hebt das Teilstück zwischen den benachbarten Schnittpunkten rot
//   hervor, ein Klick löscht es (ein Schritt je Klick), Ziehen löscht alle überstrichenen (ein Schritt je Strich);
//   Strg+Z im Befehl nimmt den letzten eigenen Schritt zurück.
// - skizze.uebernehmen: gewählte freie Kurven einer Ebene über die Kern-Info ihrer Kanten in eine Skizze (Linie,
//   Kreis, Kreisbogen); Splines bleiben frei.

import { signal } from "@preact/signals";
import { hilfslinien } from "../app/hilfen.ts";
import { ebenenSchluessel, regionenAktuell } from "../app/regionen.ts";
import { rueckgaengig, rueckgaengigImBefehl, schrittName } from "../app/zustand.ts";
import { type Feld, type Kontext, meldung, type Punkt, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, direktSetzen } from "../befehle/register.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, neueId, ohneObjekte, type SzObjekt } from "../szene/szene.ts";
import { skizzenStart } from "../werkzeuge/grundwerkzeuge.ts";
import { aufEbene, aufEbeneProjizieren } from "../werkzeuge/mathe.ts";
import * as G from "./geom2d.ts";
import { leeresModell, loeserGesperrt, ziehen as loeserZiehen } from "./modell.ts";
import { vorschlaegeAnlegen } from "./vorschlaege.ts";
import { skizzeZurHand, skizzenWerkzeugeAnmelden } from "./werkzeuge.ts";
import { aenderbar, inSkizzeUebernehmen, skizzeAktiv, skizzeBetreten, skizzeVerlassen, zielFuer } from "./modus.ts";
import { Bau, bogenZeichnen, elementVon, formVon, langlochZeichnen, neueSkizze, type SkizzenObjekt, type StrichPunkt, trimmen, trimmenStrich, type TrimmStueck, trimmStueck, ueberstricheneStuecke, type UV, uvVon, vieleckZeichnen, weltVon } from "./skizze.ts";
import { tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const welt = (o: Pick<SkizzenObjekt, "ebene">, pts: readonly G.P2[]): Vec3[] => pts.map((p) => weltVon(o.ebene, p));

// Hervorgehobenes Teilstück beim Trimmen (Welt-Polylinie), die Ansicht zeichnet es in --ansicht-fehler
export const trimmHervorhebung = signal<readonly Float32Array[] | null>(null); // je Teilstück eine Polylinie

// ── Bogen ─────────────────────────────────────────────────────────────────────────────────────────────────
type BogenArt = "dreipunkt" | "mitte" | "tangential";
const ARTEN: readonly { wert: BogenArt; name: string; hinweis: string }[] = [
  { wert: "dreipunkt", name: tr("3-Punkt"), hinweis: tr("Start, Ende, dann ein Punkt auf dem Bogen (⇧ = großer Bogen)") },
  { wert: "mitte", name: tr("Mittelpunkt"), hinweis: tr("Mitte, Start, Ende – der Drehsinn folgt der Maus") },
  { wert: "tangential", name: tr("Tangential"), hinweis: tr("Start an einem Linien- oder Bogenende der Skizze, dann das Ende") },
];

// Anschluss am Start: Ende eines Linien- oder Bogenelements der Skizze an `p` → Punktnummer und Laufrichtung
function anschluss(o: SkizzenObjekt, p: UV): { punkt: number; richtung: G.P2 } | null {
  for (const e of o.modell.elemente) {
    if (e.art === "kreis") continue;
    const f = formVon(o.modell, e);
    const enden: ["a" | "b", number][] = e.art === "linie" ? [["a", e.p[0]], ["b", e.p[1]]] : [["a", e.p[1]], ["b", e.p[2]]];
    for (const [seite, n] of enden) {
      const q = seite === "a" ? (f as G.Linie | G.Bogen).a : (f as G.Linie | G.Bogen).b;
      if (G.abstand(q, p) <= 1e-6) return { punkt: n, richtung: G.tangenteAmEnde(f, seite) };
    }
  }
  return null;
}

async function bogen(k: Kontext) {
  let art = "dreipunkt" as BogenArt;
  const gruppe = (): WahlGruppe => ({ id: "art", name: tr("Art"), taste: "a", optionen: ARTEN.map((x) => ({ wert: x.wert, name: x.name, an: art === x.wert, hinweis: x.hinweis })) });
  const setzen = (w: string) => void (ARTEN.some((x) => x.wert === w) && (art = w as BogenArt));
  k.amEnde(() => (hilfslinien.value = []));
  const start = await skizzenStart(k, {
    hinweis: () => (art === "mitte" ? tr("Mitte des Bogens setzen") : art === "tangential" ? tr("Start an einem Linienende der Skizze setzen") : tr("Start des Bogens setzen")),
    gruppen: () => [gruppe()],
    wahl: (g, w) => g === "art" && setzen(w),
  });
  const e = start.e;
  const uv = (p: Vec3): UV => aufEbene(e, p);
  const zeig = (b: G.Oder<G.Bogen> | null, extra: Vec3[][] = []) => (hilfslinien.value = [...(b && !G.istFehler(b) ? [welt({ ebene: e }, G.polylinie(b))] : []), ...extra]);
  const frage = (hinweis: string, felder: Feld[], basis: Vec3, bewegung: (p: Punkt) => void) =>
    k.frage({ hinweis, punkt: true, felder, fertigErlaubt: false, basis, zeichenEbene: e, beiBewegung: bewegung });
  const p0 = uv(start.p);
  let ergebnis: G.BogenU;
  let anfang: number | undefined; // geteilter Startpunkt (tangential)

  if (art === "tangential") {
    const sk = start.ziel.skizze ? (k.zustand().szene.objekte.get(start.ziel.skizze) as SkizzenObjekt | undefined) : undefined;
    const an = sk ? anschluss(sk, p0) : null;
    if (!an) throw fehler(tr("an einem Linienende beginnen"));
    anfang = an.punkt;
    let radius: number | null = null;
    for (;;) {
      const r = await frage(tr("Ende des Bogens setzen – oder Radius tippen"), [{ id: "Radius", name: tr("Radius"), einheit: "mm" }], start.p, (p) => zeig(radiusOderEnde(uv(aufEbeneProjizieren(e, p.p)))));
      // Mit getipptem Radius: der Kreis tangential am Start, das Ende ist die Projektion des Klicks auf ihn
      function radiusOderEnde(q: G.P2): G.Oder<G.BogenU> {
        if (radius === null) return G.bogenTangential(p0, an!.richtung, q);
        const n: G.P2 = [-an!.richtung[1], an!.richtung[0]];
        const seite = (q[0] - p0[0]) * n[0] + (q[1] - p0[1]) * n[1] >= 0 ? 1 : -1;
        const m: G.P2 = [p0[0] + seite * radius * n[0], p0[1] + seite * radius * n[1]];
        const w = Math.atan2(q[1] - m[1], q[0] - m[0]);
        const ende: G.P2 = [G.glatt(m[0] + radius * Math.cos(w)), G.glatt(m[1] + radius * Math.sin(w))];
        return G.bogenTangential(p0, an!.richtung, ende);
      }
      if (r.art === "werte") {
        if (!(r.werte[0] !== null && r.werte[0] > 0)) {
          k.ablehnen(tr("Radius muss größer als 0 sein"));
          continue;
        }
        radius = r.werte[0];
        continue;
      }
      if (r.art !== "punkt") throw fehler(tr("Ende fehlt"));
      const b = radiusOderEnde(uv(aufEbeneProjizieren(e, r.punkt.p)));
      if (G.istFehler(b)) {
        k.ablehnen(b.fehler);
        continue;
      }
      ergebnis = b;
      break;
    }
  } else if (art === "mitte") {
    const m = p0;
    let a: G.P2 | null = null;
    for (;;) {
      const r = await frage(tr("Start des Bogens setzen (legt den Radius fest)"), [], start.p, (p) => zeig(null, [[start.p, aufEbeneProjizieren(e, p.p)]]));
      if (r.art !== "punkt") throw fehler(tr("Start fehlt"));
      a = uv(aufEbeneProjizieren(e, r.punkt.p));
      if (G.abstand(a, m) <= G.EPS) {
        k.ablehnen(tr("Start liegt auf der Mitte"));
        continue;
      }
      break;
    }
    let winkel = 0;
    for (;;) {
      const r = await frage(tr("Ende setzen – oder Winkel tippen (°, negativ = im Uhrzeigersinn)"), [{ id: "Winkel", name: tr("Winkel"), einheit: "°" }], weltVon(e, m), (p) => {
        winkel = G.winkelFolgen(winkel, m, a!, uv(aufEbeneProjizieren(e, p.p)));
        zeig(G.bogenMittelpunkt(m, a!, winkel));
      });
      if (r.art === "punkt") winkel = G.winkelFolgen(winkel, m, a, uv(aufEbeneProjizieren(e, r.punkt.p)));
      else if (r.art === "werte" && r.werte[0] !== null) winkel = r.werte[0];
      else throw fehler(tr("Ende fehlt"));
      const b = G.bogenMittelpunkt(m, a, winkel);
      if (G.istFehler(b)) {
        k.ablehnen(b.fehler);
        continue;
      }
      ergebnis = b;
      break;
    }
  } else {
    let ende: G.P2 | null = null;
    for (;;) {
      const r = await frage(tr("Ende des Bogens setzen"), [], start.p, (p) => zeig(null, [[start.p, aufEbeneProjizieren(e, p.p)]]));
      if (r.art !== "punkt") throw fehler(tr("Ende fehlt"));
      ende = uv(aufEbeneProjizieren(e, r.punkt.p));
      if (G.abstand(ende, p0) <= G.EPS) {
        k.ablehnen(tr("Start und Ende sind gleich"));
        continue;
      }
      break;
    }
    let radius: number | null = null;
    const mitRadius = (q: G.P2, gross: boolean) => (radius === null ? G.bogenDreiPunkte(p0, ende!, q) : G.bogenRadius(p0, ende!, radius, q, gross));
    for (;;) {
      const r = await frage(tr("Punkt auf dem Bogen setzen – oder Radius tippen (⇧ = großer Bogen)"), [{ id: "Radius", name: tr("Radius"), einheit: "mm" }], weltVon(e, ende), (p) => zeig(mitRadius(uv(aufEbeneProjizieren(e, p.p)), !!p.fein)));
      if (r.art === "werte") {
        if (r.werte[0] === null) continue;
        const probe = G.bogenRadius(p0, ende, r.werte[0], [0, 0], false);
        if (G.istFehler(probe)) {
          k.ablehnen(probe.fehler);
          continue;
        }
        radius = r.werte[0];
        continue;
      }
      if (r.art !== "punkt") throw fehler(tr("Punkt auf dem Bogen fehlt"));
      const b = mitRadius(uv(aufEbeneProjizieren(e, r.punkt.p)), !!r.punkt.fein);
      if (G.istFehler(b)) {
        k.ablehnen(b.fehler);
        continue;
      }
      ergebnis = b;
      break;
    }
  }
  inSkizzeUebernehmen(k, start.ziel, tr("Bogen"), (m) => bogenZeichnen(m, ergebnis, anfang !== undefined ? { start: anfang, umgekehrt: ergebnis.umgekehrt } : {}));
}

// ── Langloch ──────────────────────────────────────────────────────────────────────────────────────────────
async function langloch(k: Kontext) {
  k.amEnde(() => (hilfslinien.value = []));
  const start = await skizzenStart(k, { hinweis: () => tr("Erster Mittelpunkt des Langlochs"), gruppen: () => [], wahl: () => {} });
  const e = start.e;
  const a = aufEbene(e, start.p);
  const uv = (p: Vec3): UV => aufEbene(e, aufEbeneProjizieren(e, p));
  let b: UV | null = null;
  while (!b) {
    const r = await k.frage({
      hinweis: tr("Zweiter Mittelpunkt oder Länge tippen"),
      punkt: true,
      felder: [{ id: "Laenge", name: tr("Länge"), einheit: "mm" }],
      fertigErlaubt: false,
      basis: start.p,
      zeichenEbene: e,
      beiBewegung: (p) => {
        hilfslinien.value = [[start.p, aufEbeneProjizieren(e, p.p)]];
      },
    });
    if (r.art === "punkt") {
      const q = uv(r.punkt.p);
      if (G.abstand(a, q) <= G.EPS) {
        k.ablehnen(tr("Zweiter Mittelpunkt muss verschieden sein"));
        continue;
      }
      b = q;
    } else if (r.art === "werte" && r.werte[0] !== undefined) {
      if (!(r.werte[0] > G.EPS)) {
        k.ablehnen(tr("Länge muss größer als 0 sein"));
        continue;
      }
      b = [a[0] + r.werte[0], a[1]];
    }
  }
  const l = G.abstand(a, b);
  const tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
  const abstandZurAchse = (q: UV) => Math.abs((q[0] - a[0]) * ty - (q[1] - a[1]) * tx);
  const zeig = (r: number) => {
    if (!(r > G.EPS)) {
      hilfslinien.value = [[weltVon(e, a), weltVon(e, b!)]];
      return;
    }
    const { modell } = langlochZeichnen(leeresModell(), a, b!, r);
    hilfslinien.value = modell.elemente.map((el) => welt({ ebene: e }, G.polylinie(formVon(modell, el))));
  };
  let radius = 5;
  zeig(radius);
  for (;;) {
    const r = await k.frage({
      hinweis: tr("Breite ziehen oder tippen"),
      punkt: true,
      felder: [{ id: "Breite", name: tr("Breite"), einheit: "mm", wert: radius * 2 }],
      fertigErlaubt: true,
      basis: weltVon(e, b),
      zeichenEbene: e,
      beiBewegung: (p) => zeig(abstandZurAchse(uv(p.p))),
    });
    if (r.art === "punkt") {
      const d = abstandZurAchse(uv(r.punkt.p));
      if (!(d > G.EPS)) {
        k.ablehnen(tr("Breite des Langlochs muss größer als 0 sein"));
        continue;
      }
      radius = d;
      break;
    }
    if (r.art === "werte" && r.werte[0] !== undefined) {
      if (!(r.werte[0] > G.EPS)) {
        k.ablehnen(tr("Breite des Langlochs muss größer als 0 sein"));
        continue;
      }
      radius = r.werte[0] / 2;
      break;
    }
    if (r.art === "fertig") break;
  }
  inSkizzeUebernehmen(k, start.ziel, tr("Langloch"), (m) => langlochZeichnen(m, a, b!, radius));
}

// ── Regelmäßiges Vieleck (Sechskant, Flansch …) ──────────────────────────────────────────────────────────
async function vieleck(k: Kontext) {
  let art: "innen" | "aussen" = "innen";
  let ecken = 6;
  const gruppe = (): WahlGruppe => ({
    id: "mass",
    name: tr("Maß"),
    taste: "u",
    optionen: [
      { wert: "innen", name: tr("Schlüsselweite"), an: art === "innen", hinweis: tr("Durchmesser des Innenkreises (Abstand zweier paralleler Seiten)") },
      { wert: "aussen", name: tr("Umkreis"), an: art === "aussen", hinweis: tr("Durchmesser über die Ecken") },
    ],
  });
  k.amEnde(() => (hilfslinien.value = []));
  const start = await skizzenStart(k, {
    hinweis: () => tr("Mittelpunkt des Vielecks setzen (u = Schlüsselweite/Umkreis)"),
    gruppen: () => [gruppe()],
    wahl: (g, w) => g === "mass" && (art = w === "aussen" ? "aussen" : "innen"),
  });
  const e = start.e;
  const mitte = aufEbene(e, start.p);
  const uv = (p: Vec3): UV => aufEbene(e, aufEbeneProjizieren(e, p));
  const zeig = (r: number) => {
    if (!(r > G.EPS)) {
      hilfslinien.value = [];
      return;
    }
    const { modell } = vieleckZeichnen(leeresModell(), mitte, r, ecken, { art });
    hilfslinien.value = modell.elemente.filter((el) => !el.hilfs).map((el) => welt({ ebene: e }, G.polylinie(formVon(modell, el))));
  };
  let durchmesser = 10;
  zeig(durchmesser / 2);
  for (;;) {
    const r = await k.frage({
      hinweis: art === "innen" ? tr("Schlüsselweite und Eckenzahl tippen oder Radius ziehen") : tr("Umkreis-Durchmesser und Eckenzahl tippen oder Ecke setzen"),
      punkt: true,
      felder: [
        { id: "Groesse", name: art === "innen" ? tr("Schlüsselweite") : tr("Durchmesser"), einheit: "mm", wert: durchmesser },
        { id: "Ecken", name: tr("Ecken"), wert: ecken, min: 3, max: 64, schritt: 1 },
      ],
      fertigErlaubt: true,
      basis: start.p,
      zeichenEbene: e,
      gruppen: [gruppe()],
      beiBewegung: (p) => {
        const d = G.abstand(mitte, uv(p.p));
        zeig(art === "innen" ? d * Math.cos(Math.PI / ecken) : d);
      },
    });
    if (r.art === "wahl") {
      if (r.gruppe === "mass") {
        art = r.wert === "aussen" ? "aussen" : "innen";
        zeig(durchmesser / 2);
      }
      continue;
    }
    if (r.art === "punkt") {
      const d = G.abstand(mitte, uv(r.punkt.p));
      if (!(d > G.EPS)) {
        k.ablehnen(tr("Größe des Vielecks muss größer als 0 sein"));
        continue;
      }
      const rad = art === "innen" ? d * Math.cos(Math.PI / ecken) : d;
      inSkizzeUebernehmen(k, start.ziel, tr`${ecken}-Eck`, (m) => vieleckZeichnen(m, mitte, rad, ecken, { art }));
      return;
    }
    if (r.art === "werte") {
      const g = r.werte[0] ?? durchmesser;
      const n = Math.round(r.werte[1] ?? ecken);
      if (!(g > G.EPS)) {
        k.ablehnen(tr("Größe des Vielecks muss größer als 0 sein"));
        continue;
      }
      if (n < 3 || n > 64) {
        k.ablehnen(tr("Eckenzahl muss zwischen 3 und 64 liegen"));
        continue;
      }
      durchmesser = g;
      ecken = n;
      break;
    }
    if (r.art === "fertig") break;
  }
  inSkizzeUebernehmen(k, start.ziel, tr`${ecken}-Eck`, (m) => vieleckZeichnen(m, mitte, durchmesser / 2, ecken, { art }));
}

// ── Trimmen ───────────────────────────────────────────────────────────────────────────────────────────────
// Ein Klick löscht ein Teilstück, ein Strich (Ziehen) alle überstrichenen in einem Schritt. Strg+Z im Befehl nimmt den
// letzten eigenen Trimm-Schritt zurück – steht obenauf ein fremder Schritt (Fern dazwischen), gilt das normale
// Rückgängig mit Hinweis, und der Befehl endet.
async function trimmenBefehl(k: Kontext) {
  // Fern: auch die gewählte Skizze bzw. die der gewählten Elemente
  const o = skizzeZurHand(k);
  if (!o) throw fehler(tr("Trimmen geht nur in einer Skizze – erst eine Skizze öffnen (Doppelklick)"));
  const id = aenderbar(o).id;
  const eigene: { name: string; szene: unknown }[] = []; // eigene Schritte (Name, Szene danach), jüngster zuletzt
  k.amEnde(() => (trimmHervorhebung.value = null));
  const jetzt = () => k.zustand().szene.objekte.get(id) as SkizzenObjekt | undefined;
  const zeigen = (stuecke: readonly TrimmStueck[]) => {
    const x = jetzt();
    trimmHervorhebung.value = x && stuecke.length ? stuecke.map((t) => new Float32Array(welt(x, G.polylinie(t.form)).flat())) : null;
  };
  const stueckAn = (p: Punkt) => {
    const s = jetzt();
    if (!s || p.objekt !== id || p.tag === undefined || !elementVon(s.modell, p.tag)) return null;
    return trimmStueck(s.modell, p.tag, uvVon(s.ebene, aufEbeneProjizieren(s.ebene, p.roh ?? p.p)));
  };
  const strichIn = (s: SkizzenObjekt, punkte: readonly Punkt[]): StrichPunkt[] =>
    punkte.map((p) => ({ uv: uvVon(s.ebene, aufEbeneProjizieren(s.ebene, p.roh ?? p.p)), ...(p.objekt === id && p.tag !== undefined && elementVon(s.modell, p.tag) && { element: p.tag }) }));
  const schritt = (name: string, modell: SkizzenObjekt["modell"], entfernt: number) => {
    const z = k.zustand();
    const x = aenderbar(jetzt()!); // inzwischen gesperrt (Szenenbaum, Fern): nichts übernehmen
    const szene = modell.elemente.length ? mitObjekt(z.szene, { ...x, modell }) : ohneObjekte(z.szene, [id]);
    k.uebernehmen(name, { szene, auswahl: { objekte: szene.objekte.has(id) ? [id] : [], teile: [] } });
    eigene.push({ name, szene: k.zustand().szene });
    trimmHervorhebung.value = null;
    if (entfernt) meldung.value = { text: tr`${entfernt} Bedingung${entfernt === 1 ? "" : "en"} entfernt`, art: "info" };
  };
  for (;;) {
    const s = jetzt();
    if (!s) return; // letzte Linie weggetrimmt: die Skizze ist weg
    const r = await k.frage({
      hinweis: tr("Teilstück anklicken oder mehrere überstreichen (Ziehen) – sie fallen bis zu den nächsten Schnittpunkten weg; Enter beendet"),
      punkt: true,
      felder: [],
      fertigErlaubt: true,
      zeichenEbene: s.ebene,
      fang: [],
      ...(eigene.length > 0 && { wahl: [{ wert: "zurueck", name: tr("Letztes Trimmen zurück"), taste: "Rücktaste" }], rueckgaengig: "zurueck" }),
      beiBewegung: (p) => {
        const t = stueckAn(p);
        zeigen(t ? [t] : []);
      },
      strich: (punkte) => {
        const x = jetzt();
        zeigen(x && punkte.length ? ueberstricheneStuecke(x.modell, strichIn(x, punkte)) : []);
      },
    });
    if (r.art === "fertig") return;
    if (r.art === "wahl") {
      if (r.wert !== "zurueck" || !eigene.length) continue;
      // Nur den eigenen Schritt (Name und Szene stimmen): obenauf liegt ein anderer (Fern, Live) → normales Rückgängig,
      // der Befehl endet
      const oben = eigene.at(-1)!;
      if (schrittName.peek().zurueck !== oben.name || k.zustand().szene !== oben.szene) {
        const fremd = schrittName.peek().zurueck;
        rueckgaengig();
        meldung.value = { text: tr`Rückgängig: „${fremd ?? "–"}“ war kein Trimm-Schritt – Trimmen beendet`, art: "warnung" };
        return;
      }
      if (rueckgaengigImBefehl()) eigene.pop();
      continue;
    }
    if (r.art === "strich") {
      const x = jetzt();
      if (!x) return; // die Skizze ist inzwischen weg (Fern, Rückgängig)
      const t = trimmenStrich(x.modell, ueberstricheneStuecke(x.modell, strichIn(x, r.punkte)));
      zeigen([]);
      if (!t) {
        k.ablehnen(tr("Der Strich trifft kein Element dieser Skizze"));
        continue;
      }
      // Rezepte schreiben den Strich als diese Klicks auf (gleichwertig, außer bei klicksGleich = false)
      r.klicks = t.klicks.map((c) => ({ p: weltVon(x.ebene, c.p), objekt: id, tag: c.n }));
      schritt(t.klicks.length === 1 ? tr("Trimmen") : tr`Trimmen (${t.klicks.length} Stücke)`, t.modell, t.entfernt);
      continue;
    }
    if (r.art !== "punkt") continue;
    const x = jetzt();
    if (!x) return;
    if (r.punkt.objekt !== id || r.punkt.tag === undefined || !elementVon(x.modell, r.punkt.tag)) {
      k.ablehnen(tr("Ein Element dieser Skizze anklicken"));
      continue;
    }
    const t = trimmen(x.modell, r.punkt.tag, uvVon(x.ebene, aufEbeneProjizieren(x.ebene, r.punkt.roh ?? r.punkt.p)));
    if (t) schritt(tr("Trimmen"), t.modell, t.entfernt);
  }
}

// ── In Skizze übernehmen ──────────────────────────────────────────────────────────────────────────────────
async function uebernehmenBefehl(k: Kontext) {
  const z = k.zustand();
  const kurven = z.auswahl.objekte.map((id) => z.szene.objekte.get(id)).filter((o): o is Extract<SzObjekt, { art: "kurve" }> => o?.art === "kurve" && !!o.ebene);
  if (!kurven.length) throw fehler(tr("Erst freie Kurven einer Ebene wählen"));
  const e = kurven[0].ebene!;
  const ziel = zielFuer(z.szene, e);
  const sk = ziel.skizze ? (z.szene.objekte.get(ziel.skizze) as SkizzenObjekt) : neueSkizze(z.szene, neueId("s"), ziel.ebene, ziel.bezug);
  const b = new Bau(sk.modell);
  // Punkte über ihre Lage teilen (Polylinien-Ecken), auf 1e-6 mm
  const punkte = new Map<string, number>();
  const punkt = (q: Vec3): number => {
    const [u, v] = uvVon(sk.ebene, q);
    const s = `${Math.round(u * 1e6)},${Math.round(v * 1e6)}`;
    let n = punkte.get(s);
    if (n === undefined) punkte.set(s, (n = b.punkt([u, v])));
    return n;
  };
  const weg: string[] = [];
  let splines = 0;
  for (const o of kurven) {
    if (ebenenSchluessel(o.ebene!) !== ebenenSchluessel(e)) continue; // nur Kurven derselben Ebene (auch gleicher Versatz)
    const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
    let alle = true;
    for (const kt of info.kanten) {
      if (kt.typ === "linie") b.linie(punkt(kt.a), punkt(kt.b));
      else if (kt.kreis && kt.typ === "kreis") {
        const m = uvVon(sk.ebene, kt.kreis.mitte);
        const a = uvVon(sk.ebene, kt.a), bb = uvVon(sk.ebene, kt.b);
        if (G.abstand(a, bb) <= 1e-9) b.kreis(b.punkt(m), kt.kreis.radius);
        else {
          // Laufrichtung gegen den Uhrzeigersinn um die Skizzennormale: gleichsinnig, wenn die Kreisnormale mitzeigt
          const gleich = kt.kreis.normale[0] * sk.ebene.normale[0] + kt.kreis.normale[1] * sk.ebene.normale[1] + kt.kreis.normale[2] * sk.ebene.normale[2] > 0;
          const pm = b.punkt(m);
          if (gleich) b.bogen(pm, punkt(kt.a), punkt(kt.b));
          else b.bogen(pm, punkt(kt.b), punkt(kt.a));
        }
      } else {
        alle = false;
        splines++;
      }
    }
    if (alle) weg.push(o.id);
  }
  if (!b.neu.length) throw fehler(splines ? tr`${splines} Spline${splines === 1 ? "" : "s"} bleiben frei` : tr("Nichts zu übernehmen"));
  // Vorschläge (fast waagrecht …) an den neuen Teilen – blass, unwirksam bis bestätigt (skizze/vorschlaege.ts)
  const neuTeile = new Set([...b.neu, ...b.neu.flatMap((n) => elementVon(b.modell, n)?.p ?? [])]);
  const v = vorschlaegeAnlegen(b.modell, neuTeile);
  let szene = mitObjekt(ohneObjekte(z.szene, weg), { ...sk, modell: v.modell });
  k.uebernehmen(tr("In Skizze übernehmen"), { szene, auswahl: { objekte: [sk.id], teile: [] } });
  const texte = [
    ...(v.anzahl ? [tr`${v.anzahl} Vorschl${v.anzahl === 1 ? "ag" : tr("äge")} (blass): ✓ übernimmt, × verwirft`] : []),
    ...(v.grund ? [v.grund] : []),
    ...(splines ? [tr`${splines} Spline${splines === 1 ? "" : "s"} bleiben frei`] : []),
  ];
  if (texte.length) meldung.value = { text: texte.join(" · "), art: "info" };
  if (k.quelle === "nutzer") skizzeBetreten(sk.id);
  void szene;
  await regionenAktuell();
}

// ── Ziehen im Skizzenmodus ───────────────────────────────────────────────────────────────────────────────────
// Die Ansicht startet ihn beim Druck auf ein Element der aktiven Skizze: nahe einem Endpunkt (15 % der Länge, höchstens
// 2 mm) wird der Punkt gezogen, sonst das Element. Je Bild löst der Löser `ziehen` (geringste Bewegung, Bedingungen
// gelten), die Anzeige zeigt das Modell aus skizzenVorschau ohne Kernaufruf; Loslassen = ein Schritt „Skizze ziehen“.
export const SKIZZE_ZIEHEN_ID = "skizze.ziehen";
export interface SkizzeZiehenParameter {
  skizze: string;
  element: number;
  start: Vec3; // Druckstelle (Welt)
}
export const skizzenVorschau = signal<{ id: string; modell: SkizzenObjekt["modell"] } | null>(null);

// Was wird gezogen: ein Endpunkt (nah genug) oder das Element
export function ziehZiel(o: SkizzenObjekt, element: number, p: UV): number {
  const e = elementVon(o.modell, element);
  if (!e) return element;
  const f = formVon(o.modell, e);
  const grenze = Math.min(2, 0.15 * G.laenge(f));
  const enden = e.art === "linie" ? [e.p[0], e.p[1]] : e.art === "bogen" ? [e.p[1], e.p[2]] : [];
  let best: { n: number; d: number } | null = null;
  for (const n of enden) {
    const q = o.modell.punkte.find((x) => x.n === n)!;
    const d = G.abstand([q.u, q.v], p);
    if (d <= grenze && (!best || d < best.d)) best = { n, d };
  }
  return best?.n ?? element;
}

// Bezugspunkt des Lösers beim Ziehen: ein Punkt selbst, eine Linie ihre Mitte, ein Kreis/Bogen sein Mittelpunkt. Das Ziel
// ist dieser Anker plus der Mausweg seit dem Druck – sonst spränge ein am Umfang gegriffener Kreis um seinen Radius.
export function ziehAnker(m: SkizzenObjekt["modell"], ziel: number): UV | null {
  const p = m.punkte.find((x) => x.n === ziel);
  if (p) return [p.u, p.v];
  const e = elementVon(m, ziel);
  if (!e) return null;
  const lage = (n: number): UV => { const q = m.punkte.find((x) => x.n === n)!; return [q.u, q.v]; };
  if (e.art === "linie") {
    const a = lage(e.p[0]), b = lage(e.p[1]);
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }
  return lage(e.p[0]);
}

async function ziehenBefehl(k: Kontext) {
  const par = k.parameter as SkizzeZiehenParameter | undefined;
  const z = k.zustand();
  const o = par ? z.szene.objekte.get(par.skizze) : undefined;
  if (!par || o?.art !== "skizze") return;
  aenderbar(o);
  const halt = loeserGesperrt(o.modell);
  if (halt) throw fehler(halt);
  const start = uvVon(o.ebene, aufEbeneProjizieren(o.ebene, par.start));
  const ziel = ziehZiel(o, par.element, start);
  let letztes: SkizzenObjekt["modell"] | null = null;
  k.amEnde(() => (skizzenVorschau.value = null));
  const anker = ziehAnker(o.modell, ziel) ?? start;
  const zu = (p: Punkt): SkizzenObjekt["modell"] | null => {
    const q = uvVon(o.ebene, aufEbeneProjizieren(o.ebene, p.p));
    return loeserZiehen(o.modell, ziel, [anker[0] + q[0] - start[0], anker[1] + q[1] - start[1]]);
  };
  const r = await k.frage({
    hinweis: tr("Ziehen – Loslassen übernimmt, Esc bricht ab"),
    punkt: true,
    felder: [],
    fertigErlaubt: true,
    zug: true,
    zugEbene: o.ebene,
    beiBewegung: (p) => {
      const m = zu(p);
      if (m) skizzenVorschau.value = { id: o.id, modell: (letztes = m) };
    },
  });
  if (r.art === "punkt") letztes = zu(r.punkt) ?? letztes;
  if (!letztes || letztes === o.modell) return;
  const jetzt = k.zustand();
  if (jetzt.szene.objekte.get(o.id) !== o) return; // inzwischen geändert
  k.uebernehmen(tr("Skizze ziehen"), { szene: mitObjekt(jetzt.szene, { ...o, modell: letztes }), auswahl: jetzt.auswahl });
}

// ── Öffnen / Fertig ────────────────────────────────────────────────────────────────────────────────────────────
// Skizze öffnen: die gewählte (Outliner, Doppelklick); Fertig: Modus verlassen
function oeffnen(k: Kontext) {
  const z = k.zustand();
  const id = z.auswahl.objekte.find((x) => z.szene.objekte.get(x)?.art === "skizze") ?? z.auswahl.teile.find((t) => t.art === "element")?.objekt;
  if (!id) throw fehler(tr("Erst eine Skizze wählen"));
  skizzeBetreten(id);
}

let angemeldet = false;
export function skizzenBefehleAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen("kurven.bogen", bogen);
  ausfuehrungSetzen("kurven.langloch", langloch);
  ausfuehrungSetzen("kurven.vieleck", vieleck);
  ausfuehrungSetzen("kurven.trimmen", trimmenBefehl);
  ausfuehrungSetzen("skizze.uebernehmen", uebernehmenBefehl);
  ausfuehrungSetzen("skizze.oeffnen", async (k) => oeffnen(k));
  direktSetzen("skizze.fertig", () => skizzeVerlassen());
  ausfuehrungSetzen(SKIZZE_ZIEHEN_ID, ziehenBefehl);
  skizzenWerkzeugeAnmelden();
  void skizzeAktiv;
}
