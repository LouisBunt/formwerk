// 3D-Formwerkzeuge (Etappe 1a + 1b Voll-CAD):
//   - koerper.drehen: Drehkörper (Revolve) – geschlossene gezeichnete Fläche um eine Achse drehen (op_drehen, WASM + nativ).
//   - koerper.loft:   Übergang (Loft) – Körper durch mindestens zwei geschlossene Flächen (op_loft, WASM + nativ; ohne
//                     das instabile glaetten, Kreise exakt als Ellipse, übrige geschlossene Flächen als Rand-Spline).
//   - koerper.sweep:  Austragen (Sweep) – geschlossenes Profil (auch mit Löchern) entlang einer Kurve, Skizzenkette oder
//                     Körperkante austragen (op_sweep, WASM + nativ).
//   - koerper.teilen: Körper teilen – Körper an X/Y/Z-Ebene, Konstruktionsebene oder ebener Fläche zerschneiden
//                     (op_teilen, WASM + nativ; behält beide Seiten oder eine Seite, führt Flächenfarben nach).
// Alle Befehle nutzen Vorschau, Hilfslinien und genau EINEN Rückgängig-Schritt.

import { ebenenAktuell } from "../app/ebenen.ts";
import { hilfslinien, vorschauErsetztListe, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { zeichnungAnmelden } from "../export/zeichnung.ts";
import { baugruppeAnmelden } from "./baugruppe.ts";
import { stuecklisteAnmelden } from "./stueckliste.ts";
import { normteileBauAnmelden } from "./normteile-bau.ts";
import { vollcadFormenAnmelden } from "./vollcad-formen.ts";
import { blechAnmelden } from "./blech.ts";
import { freiformBefehleAnmelden } from "../freiform/befehle.ts";
import { type Region, regionenAktuell } from "../app/regionen.ts";
import { type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import { DREHEN_MIN_WINKEL, type Ergebnisse, type Handle, type Info, type LoftQuerschnitt, type Vec3 } from "../kern2/protokoll.ts";
import { skizzenKurven } from "../skizze/kurven.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { anwenden, ausEbene, einheit, EINS, invers, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "./mathe.ts";
import { flach } from "./merkmale.ts";
import { weltHuelle } from "./transform.ts";

export const DREHEN_KOERPER_ID = "koerper.drehen";
export const LOFT_ID = "koerper.loft";
export const SWEEP_ID = "koerper.sweep";
export const TEILEN_ID = "koerper.teilen";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type AchsWahl = "x" | "y" | "z" | "frei";
interface Achse {
  punkt: Vec3;
  richtung: Vec3;
}

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const nurDiese = (ids: string[]) => ({ objekte: ids, teile: [] });
function nummeriert(z: Zustand, name: string): string {
  let n = 1;
  const namen = new Set([...z.szene.objekte.values()].map((o) => o.name));
  while (namen.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}
const koerperObjekt = (z: Zustand, handle: Handle, name: string): Koerper => ({
  id: neueId(), name: nummeriert(z, name), art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [],
});

const WELT_ACHSEN: Readonly<Record<"x" | "y" | "z", Vec3>> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

// Weltursprung senkrecht auf die Profilebene projiziert – damit liegen X/Y/Z-Drehachsen auch auf versetzten Ebenen in der Profilebene
function ebenenUrsprung(region: Region): Vec3 {
  const n = einheit(region.ebene.normale);
  return mal(n, punkt(region.ebene.ursprung, n));
}

// Standardachse in der Profilebene wählen, die das Profil möglichst nicht schneidet (z. B. Profil in XY mit x ≥ 0 → Y-Achse)
function standardAchse(region: Region, info: Info): { wahl: AchsWahl; frei: Achse | null } {
  const n = einheit(region.ebene.normale);
  const ursprung = ebenenUrsprung(region);
  const inEbene = (["z", "y", "x"] as const).filter((a) => Math.abs(punkt(WELT_ACHSEN[a], n)) < 1e-4);
  const schneidetNicht = (p0: Vec3, d: Vec3): boolean => {
    const quer = kreuz(n, d);
    if (laenge(quer) < 1e-6) return false;
    const min = info.min, max = info.max;
    let lo = Infinity, hi = -Infinity;
    for (let e = 0; e < 8; e++) {
      const p: Vec3 = [e & 1 ? max[0] : min[0], e & 2 ? max[1] : min[1], e & 4 ? max[2] : min[2]];
      const s = punkt(minus(p, p0), quer);
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    return lo >= -1e-6 || hi <= 1e-6;
  };
  for (const a of inEbene) if (schneidetNicht(ursprung, WELT_ACHSEN[a])) return { wahl: a, frei: null };
  if (inEbene.length) return { wahl: inEbene[0], frei: null };
  // Schräge Konstruktionsebene ohne passende Weltachse: Ebenenachsen u/v durch den Ebenenursprung prüfen
  const u = einheit(region.ebene.xRichtung);
  const v = einheit(kreuz(n, u));
  for (const d of [v, u]) if (laenge(d) > 1e-6 && schneidetNicht(region.ebene.ursprung, d)) return { wahl: "frei", frei: { punkt: region.ebene.ursprung, richtung: d } };
  return { wahl: "frei", frei: { punkt: region.ebene.ursprung, richtung: u } };
}

// Hilfslinie für die Drehachse über die Ausdehnung des Profils hinaus
function achsLinie(a: Achse, info: Info): Vec3[] {
  const mitte: Vec3 = [(info.min[0] + info.max[0]) / 2, (info.min[1] + info.max[1]) / 2, (info.min[2] + info.max[2]) / 2];
  const d = einheit(a.richtung);
  const spanne = Math.max(40, laenge(minus(info.max, info.min)) * 1.6);
  const proj = punkt(minus(mitte, a.punkt), d);
  const zentrum = plus(a.punkt, mal(d, proj));
  return [minus(zentrum, mal(d, spanne)), plus(zentrum, mal(d, spanne))];
}

// Region aus Auswahl holen oder per Klick erfragen
async function profilWaehlen(k: Kontext, leerText: string, klickText: string): Promise<Region> {
  const rs = await regionenAktuell();
  if (!rs.length) throw fehler(leerText);
  const a = k.zustand().auswahl.objekte;
  const direkt = rs.filter((r) => a.includes(r.id));
  if (direkt.length === 1) return direkt[0];
  const ueberKurve = rs.filter((r) => r.kurven.some((id) => a.includes(id)));
  if (ueberKurve.length === 1) return ueberKurve[0];
  for (;;) {
    const r = await k.frage({ hinweis: klickText, punkt: true, felder: [], fertigErlaubt: false });
    if (r.art !== "punkt") {
      k.ablehnen(klickText);
      continue;
    }
    const treffer = rs.find((x) => x.id === r.punkt.objekt);
    if (treffer) return treffer;
    if (k.quelle !== "nutzer") {
      for (const x of rs) {
        const d = await k.kern.anfrage("messen", { a: { handle: x.handle }, b: { punkt: r.punkt.p } }, { signal: k.signal });
        if (d.abstand <= 1e-6) return x;
      }
    }
  }
}

// Gerade Kante eines angeklickten Objekts (Körper, freie Kurve oder Skizzenlinie) als freie Drehachse auslesen
async function kanteAlsAchse(k: Kontext, objektId: string, klickPunkt: Vec3, tag?: number): Promise<Achse | null> {
  const o = k.zustand().szene.objekte.get(objektId);
  if (!o) return null;
  if (o.art === "skizze") {
    const pMap = new Map(o.modell.punkte.map((p) => [p.n, p]));
    const linien = o.modell.elemente.filter((e) => e.art === "linie" && e.p.length >= 2);
    if (!linien.length) return null;
    const gewaehlt = tag !== undefined ? linien.find((e) => e.n === tag) : undefined;
    let best: Achse | null = null, bestAbstand = Infinity;
    for (const e of gewaehlt ? [gewaehlt] : linien) {
      const pa = pMap.get(e.p[0]), pb = pMap.get(e.p[1]);
      if (!pa || !pb) continue;
      const a = ausEbene(o.ebene, pa.u, pa.v), b = ausEbene(o.ebene, pb.u, pb.v);
      const ab = minus(b, a);
      const l = laenge(ab);
      if (l < 1e-6) continue;
      const dir = einheit(ab);
      const t = Math.max(0, Math.min(l, punkt(minus(klickPunkt, a), dir)));
      const abstand = laenge(minus(klickPunkt, plus(a, mal(dir, t))));
      if (abstand < bestAbstand) {
        bestAbstand = abstand;
        best = { punkt: a, richtung: dir };
      }
    }
    return best;
  }
  if (o.art !== "koerper" && o.art !== "kurve") return null;
  const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
  const kante = tag !== undefined ? info.kanten.find((e) => e.tag === tag && e.typ === "linie") : info.kanten.find((e) => e.typ === "linie");
  if (!kante) return null;
  const a = anwenden(o.platzierung, kante.a), b = anwenden(o.platzierung, kante.b);
  const d = minus(b, a);
  if (laenge(d) < 1e-6) return null;
  return { punkt: a, richtung: einheit(d) };
}

// ── Befehl: Drehkörper (Revolve) ──────────────────────────────────────────────────────────────────────────────
async function drehenKoerper(k: Kontext) {
  const region = await profilWaehlen(
    k,
    tr("Drehkörper braucht eine geschlossene gezeichnete Fläche – zeichne erst ein Profil (z. B. Rechteck oder Kreis)."),
    tr("Gezeichnete Fläche zum Drehen anklicken"),
  );
  const info = await k.kern.anfrage("info", { handle: region.handle }, { signal: k.signal });
  const start = standardAchse(region, info);
  const ursprung = ebenenUrsprung(region);
  let achsWahl: AchsWahl = start.wahl;
  let freieAchse: Achse | null = start.frei;
  let winkel = 360;

  const aktuelleAchse = (): Achse => (achsWahl === "frei" && freieAchse ? freieAchse : { punkt: ursprung, richtung: WELT_ACHSEN[achsWahl === "frei" ? "z" : achsWahl] });
  const schluessel = () => {
    const a = aktuelleAchse();
    return `${a.punkt.join(",")}|${a.richtung.join(",")}|${winkel}`;
  };
  const rechnen = (a: Achse, w: number) => k.kern.anfrage("drehen", { profil: region.handle, achse: a, winkel: w }, { signal: k.signal });

  let vorschauFehler: string | null = null;
  const v = new Vorschau<string, Handle>(
    async () => {
      const r = await rechnen(aktuelleAchse(), winkel);
      k.belegen(r.koerper);
      return r.koerper;
    },
    (h) => k.freigeben(h),
  );
  let uebernimmt = false;
  v.onAenderung = (s) => {
    if (uebernimmt) return;
    vorschauKoerper.value = s.ergebnis ?? null;
    vorschauFehler = s.fehler ? (s.fehler instanceof Error ? s.fehler.message : String(s.fehler)) : null;
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    hilfslinien.value = [];
  });

  const aktualisieren = () => {
    hilfslinien.value = [achsLinie(aktuelleAchse(), info)];
    v.setze(schluessel());
  };
  aktualisieren();

  const frage = (): Omit<Anforderung, "beantworten"> => {
    const opt = (wert: string, name: string, an: boolean) => ({ wert, name, ...(an && { an: true }) });
    const gruppen: WahlGruppe[] = [
      {
        id: "achse",
        name: tr("Achse"),
        taste: "a",
        optionen: [
          opt("x", "X", achsWahl === "x"),
          opt("y", "Y", achsWahl === "y"),
          opt("z", "Z", achsWahl === "z"),
          ...(freieAchse ? [opt("frei", tr("Gewählte Kante"), achsWahl === "frei")] : []),
        ],
      },
    ];
    const felder: Feld[] = [
      { id: "winkel", name: tr("Winkel"), einheit: "°", wert: winkel, min: DREHEN_MIN_WINKEL, max: 360, schritt: 15, startwert: 360 },
    ];
    const infoZeilen: InfoZeile[] = [];
    if (vorschauFehler) infoZeilen.push({ name: tr("Hinweis"), wert: vorschauFehler });
    const hinweis = vorschauFehler
      ? tr`Drehkörper geht so nicht: ${vorschauFehler} – andere Achse wählen (Taste A)`
      : tr`Drehkörper um ${achsWahl === "frei" ? tr("gewählte Kante") : achsWahl.toUpperCase()} (${winkel}°) – Enter übernimmt, gerade Kante als Achse anklicken`;
    return { hinweis, punkt: true, felder, gruppen, fertigErlaubt: true, info: infoZeilen };
  };

  for (;;) {
    await v.untaetig();
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "wahl":
        if (a.gruppe === "achse" && (a.wert === "x" || a.wert === "y" || a.wert === "z" || (a.wert === "frei" && freieAchse))) {
          achsWahl = a.wert;
          aktualisieren();
        } else k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "werte": {
        const w = a.werte[0];
        if (w === undefined || Number.isNaN(w)) continue;
        if (!(Number.isFinite(w) && w >= DREHEN_MIN_WINKEL && w <= 360)) {
          k.ablehnen(tr`Winkel muss zwischen ${DREHEN_MIN_WINKEL}° und 360° liegen`);
          continue;
        }
        winkel = w;
        aktualisieren();
        continue;
      }
      case "feld":
        if (a.feld === "winkel" && typeof a.wert === "number") {
          if (!(Number.isFinite(a.wert) && a.wert >= DREHEN_MIN_WINKEL && a.wert <= 360)) {
            k.ablehnen(tr`Winkel muss zwischen ${DREHEN_MIN_WINKEL}° und 360° liegen`);
            continue;
          }
          winkel = a.wert;
          aktualisieren();
        } else k.ablehnen(tr`Feld „${a.feld}“ passt hier nicht`);
        continue;
      case "punkt": {
        if (a.punkt.objekt) {
          const neu = await kanteAlsAchse(k, a.punkt.objekt, a.punkt.p, a.punkt.tag);
          if (neu) {
            freieAchse = neu;
            achsWahl = "frei";
            aktualisieren();
            continue;
          }
        }
        k.ablehnen(tr("Eine gerade Kante oder Linie als Drehachse anklicken (oder X/Y/Z wählen)"));
        continue;
      }
      case "fertig": {
        uebernimmt = true;
        await v.untaetig();
        let handle: Handle;
        if (v.passtZu(schluessel())) {
          handle = v.uebernehmen()!;
        } else {
          try {
            const r = await rechnen(aktuelleAchse(), winkel);
            k.belegen(r.koerper);
            handle = r.koerper;
          } catch (e) {
            uebernimmt = false;
            const text = e instanceof Error ? e.message : String(e);
            k.ablehnen(text);
            continue;
          }
        }
        const z = k.zustand();
        const o = koerperObjekt(z, handle, tr("Drehkörper"));
        k.uebernehmen(tr("Drehkörper"), { szene: mitObjekt(z.szene, o), auswahl: nurDiese([o.id]) });
        return;
      }
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }
}

// ── Helfer: Geschlossene Region in einen LoftQuerschnitt umwandeln ────────────────────────────────────────────
// Vollkreise werden exakt als Ellipse übergeben (analytische Genauigkeit); sonstige geschlossene Regionen ohne Löcher
// über ihre geordnete Rand-Polylinie als geschlossener Spline (op_loft erwartet Ellipsen oder geschlossene Punkt-Splines).
async function regionZuQuerschnitt(k: Kontext, r: Region): Promise<LoftQuerschnitt> {
  const info = await k.kern.anfrage("info", { handle: r.handle }, { signal: k.signal });
  if (info.kanten.length === 1 && info.kanten[0].typ === "kreis") {
    const k0 = info.kanten[0];
    const radius = k0.kreis?.radius ?? k0.laenge / (2 * Math.PI);
    const mitte = k0.kreis?.mitte ?? info.flaechen[0]?.mitte ?? k0.mitte;
    if (radius > 1e-6) {
      return {
        art: "ellipse",
        mitte,
        normale: einheit(k0.kreis?.normale ?? r.ebene.normale),
        xAchse: einheit(r.ebene.xRichtung),
        a: radius,
        b: radius,
      };
    }
  }
  const netz = await k.kern.anfrage("tessellieren", { handle: r.handle, qualitaet: "export" }, { signal: k.signal });
  const segmente: Vec3[][] = [];
  for (const kante of netz.kanten) {
    const pts: Vec3[] = [];
    for (let i = 0; i + 2 < kante.punkte.length; i += 3) pts.push([kante.punkte[i], kante.punkte[i + 1], kante.punkte[i + 2]]);
    if (pts.length >= 2) segmente.push(pts);
  }
  if (!segmente.length) throw fehler(tr("Die gewählte Fläche hat keine verwertbare Außenkontur"));
  // Segmente zu einer geschlossenen Schleife verketten
  const gleich = (a: Vec3, b: Vec3) => laenge(minus(a, b)) < 1e-3;
  const benutzt = new Uint8Array(segmente.length);
  const kette: Vec3[] = [...segmente[0]];
  benutzt[0] = 1;
  let anzahl = 1;
  while (anzahl < segmente.length) {
    const ende = kette[kette.length - 1];
    let gefunden = -1, rueck = false;
    for (let i = 0; i < segmente.length; i++) {
      if (benutzt[i]) continue;
      const s = segmente[i];
      if (gleich(s[0], ende)) { gefunden = i; rueck = false; break; }
      if (gleich(s[s.length - 1], ende)) { gefunden = i; rueck = true; break; }
    }
    if (gefunden < 0) break;
    benutzt[gefunden] = 1;
    anzahl++;
    const s = rueck ? [...segmente[gefunden]].reverse() : segmente[gefunden];
    for (let j = 1; j < s.length; j++) kette.push(s[j]);
  }
  if (anzahl < segmente.length) throw fehler(tr("Loft unterstützt derzeit nur geschlossene Flächen ohne Löcher"));
  // Schließpunkt entfernen und doppelte Nachbarn filtern
  if (kette.length > 1 && gleich(kette[0], kette[kette.length - 1])) kette.pop();
  const sauber: Vec3[] = [];
  for (const p of kette) if (!sauber.length || !gleich(sauber[sauber.length - 1], p)) sauber.push(p);
  if (sauber.length < 3) throw fehler(tr("Die gewählte Fläche hat zu wenige Randpunkte für einen Übergang"));
  return { art: "spline", punkte: sauber };
}

// ── Befehl: Übergang (Loft) ───────────────────────────────────────────────────────────────────────────────────
async function loftBefehl(k: Kontext) {
  const rs = await regionenAktuell();
  if (rs.length < 2) throw fehler(tr("Übergang (Loft) braucht mindestens zwei geschlossene gezeichnete Flächen auf verschiedenen Ebenen."));

  // Vorauswahl aus der Szene übernehmen (Regionen direkt oder über ihre Kurven)
  const gewaehlt: Region[] = [];
  const zufuegen = (r: Region) => {
    if (!gewaehlt.some((x) => x.id === r.id)) gewaehlt.push(r);
  };
  for (const id of k.zustand().auswahl.objekte) {
    const direkt = rs.find((r) => r.id === id);
    if (direkt) zufuegen(direkt);
    else {
      // Nur eindeutig zuordnen: auf einer Ebene mit mehreren Regionen (z. B. Ring + Innenkreis) darf die Kurve kein falsches Profil raten
      const ueber = rs.filter((r) => r.kurven.includes(id));
      if (ueber.length === 1) zufuegen(ueber[0]);
    }
  }

  let gerade = false; // ruled: false = glatt, true = gerade; glaetten bleibt bewusst false (OCCT-Stabilität)
  const querschnittCache = new Map<string, LoftQuerschnitt>();
  const querschnittFuer = async (r: Region): Promise<LoftQuerschnitt> => {
    let q = querschnittCache.get(r.id);
    if (!q) {
      q = await regionZuQuerschnitt(k, r);
      querschnittCache.set(r.id, q);
    }
    return q;
  };

  const schluessel = () => `${gewaehlt.map((r) => r.id).join(",")}@${gerade ? "1" : "0"}`;
  const rechnen = async () => {
    const querschnitte: LoftQuerschnitt[] = [];
    for (const r of gewaehlt) querschnitte.push(await querschnittFuer(r));
    return k.kern.anfrage("loft", { querschnitte, solid: true, ruled: gerade, glaetten: false }, { signal: k.signal });
  };

  let vorschauFehler: string | null = null;
  const v = new Vorschau<string, Handle>(
    async () => {
      const r = await rechnen();
      k.belegen(r.koerper);
      return r.koerper;
    },
    (h) => k.freigeben(h),
  );
  let uebernimmt = false;
  v.onAenderung = (s) => {
    if (uebernimmt) return;
    vorschauKoerper.value = s.ergebnis ?? null;
    vorschauFehler = s.fehler ? (s.fehler instanceof Error ? s.fehler.message : String(s.fehler)) : null;
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
  });

  const aktualisieren = () => {
    vorschauFehler = null;
    if (gewaehlt.length >= 2) v.setze(schluessel());
    else {
      v.verwerfen();
      vorschauKoerper.value = null;
    }
  };
  aktualisieren();

  const frage = (): Omit<Anforderung, "beantworten"> => {
    const opt = (wert: string, name: string, an: boolean, hinweis: string) => ({ wert, name, hinweis, ...(an && { an: true }) });
    const gruppen: WahlGruppe[] = [
      {
        id: "form",
        name: tr("Übergang"),
        taste: "f",
        optionen: [
          opt("glatt", tr("glatt"), !gerade, tr("Geschwungener Übergang zwischen den Profilen")),
          opt("gerade", tr("gerade"), gerade, tr("Geradlinige Verbindung (z. B. Kegelstumpf, Trichter)")),
        ],
      },
    ];
    const infoZeilen: InfoZeile[] = [{ name: tr("Profile"), wert: tr`${gewaehlt.length} gewählt` }];
    if (vorschauFehler) infoZeilen.push({ name: tr("Hinweis"), wert: vorschauFehler });
    const hinweis = gewaehlt.length < 2
      ? tr`Geschlossene Fläche ${gewaehlt.length + 1} anklicken (mindestens 2 Profile für den Übergang)`
      : vorschauFehler
        ? tr`Übergang geht so nicht: ${vorschauFehler}`
        : tr`Übergang durch ${gewaehlt.length} Profile – Enter übernimmt, weitere Fläche anklicken zum Ergänzen`;
    return { hinweis, punkt: true, felder: [], gruppen, fertigErlaubt: gewaehlt.length >= 2, info: infoZeilen };
  };

  for (;;) {
    await v.untaetig();
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "wahl":
        if (a.gruppe === "form" && (a.wert === "glatt" || a.wert === "gerade")) {
          gerade = a.wert === "gerade";
          aktualisieren();
        } else k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "punkt": {
        let treffer = rs.find((x) => x.id === a.punkt.objekt);
        if (!treffer && a.punkt.objekt) {
          const ueber = rs.filter((x) => x.kurven.includes(a.punkt.objekt!));
          if (ueber.length === 1) treffer = ueber[0];
          else if (ueber.length > 1) {
            for (const x of ueber) {
              const d = await k.kern.anfrage("messen", { a: { handle: x.handle }, b: { punkt: a.punkt.p } }, { signal: k.signal });
              if (d.abstand <= 1e-6) { treffer = x; break; }
            }
          }
        }
        if (!treffer && k.quelle !== "nutzer") {
          for (const x of rs) {
            const d = await k.kern.anfrage("messen", { a: { handle: x.handle }, b: { punkt: a.punkt.p } }, { signal: k.signal });
            if (d.abstand <= 1e-6) { treffer = x; break; }
          }
        }
        if (!treffer) {
          k.ablehnen(tr("Daneben – eine geschlossene gezeichnete Fläche anklicken"));
          continue;
        }
        const idx = gewaehlt.findIndex((x) => x.id === treffer!.id);
        if (idx >= 0) gewaehlt.splice(idx, 1);
        else gewaehlt.push(treffer);
        aktualisieren();
        continue;
      }
      case "fertig": {
        if (gewaehlt.length < 2) {
          k.ablehnen(tr("Mindestens zwei geschlossene Flächen wählen"));
          continue;
        }
        uebernimmt = true;
        await v.untaetig();
        let handle: Handle;
        if (v.passtZu(schluessel())) {
          handle = v.uebernehmen()!;
        } else {
          try {
            const r = await rechnen();
            k.belegen(r.koerper);
            handle = r.koerper;
          } catch (e) {
            uebernimmt = false;
            const text = e instanceof Error ? e.message : String(e);
            k.ablehnen(text);
            continue;
          }
        }
        const z = k.zustand();
        const o = koerperObjekt(z, handle, tr("Übergang"));
        k.uebernehmen(tr("Übergang (Loft)"), { szene: mitObjekt(z.szene, o), auswahl: nurDiese([o.id]) });
        meldung.value = { text: tr`„${o.name}“ aus ${gewaehlt.length} Profilen angelegt`, art: "info" };
        return;
      }
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }
}

// ── Helfer für Sweep: Pfad-Handles und Hilfslinien aus Kurve, Skizze oder Körperkante auslesen ────────────────
interface SweepPfad {
  id: string;
  pfad: Handle;
  pfadKurven: Handle[];
  linien: Vec3[][];
}

// Zusammenhängende Nicht-Hilfs-Elemente einer Skizze ab Startelement (oder alle, wenn kein Startelement angegeben)
async function skizzenPfad(k: Kontext, o: Extract<SzObjekt, { art: "skizze" }>, klickPunkt?: Vec3, tag?: number): Promise<SweepPfad | null> {
  const aktiv = o.modell.elemente.filter((e) => !e.hilfs);
  if (!aktiv.length) return null;
  const kurvenMap = await skizzenKurven(k.kern, o);
  const pMap = new Map(o.modell.punkte.map((p) => [p.n, p]));
  const endPunkte = (e: (typeof aktiv)[number]): number[] => (e.art === "linie" ? e.p.slice(0, 2) : e.art === "bogen" ? e.p.slice(1, 3) : []);

  let start = tag !== undefined ? aktiv.find((e) => e.n === tag) : undefined;
  if (!start && klickPunkt) {
    let best = Infinity;
    for (const e of aktiv) {
      const h = kurvenMap.get(e.n);
      if (h === undefined) continue;
      const d = await k.kern.anfrage("messen", { a: { handle: h }, b: { punkt: klickPunkt } }, { signal: k.signal });
      if (d.abstand < best) (best = d.abstand), (start = e);
    }
  }
  start ??= aktiv[0];
  let gruppe: (typeof aktiv)[number][];
  if (start.art === "kreis") gruppe = [start];
  else {
    const gesehen = new Set<number>([start.n]);
    const wartend = [start];
    gruppe = [start];
    const nah2 = (a: number, b: number) => {
      if (a === b) return true;
      const pa = pMap.get(a), pb = pMap.get(b);
      return !!pa && !!pb && Math.hypot(pa.u - pb.u, pa.v - pb.v) < 1e-4;
    };
    while (wartend.length) {
      const cur = wartend.pop()!;
      const curPts = endPunkte(cur);
      for (const e of aktiv) {
        if (gesehen.has(e.n) || e.art === "kreis") continue;
        const ePts = endPunkte(e);
        if (curPts.some((a) => ePts.some((b) => nah2(a, b)))) {
          gesehen.add(e.n);
          gruppe.push(e);
          wartend.push(e);
        }
      }
    }
  }
  const handles = gruppe.map((e) => kurvenMap.get(e.n)).filter((h): h is Handle => h !== undefined);
  if (!handles.length) return null;
  const linien: Vec3[][] = [];
  for (const h of handles) {
    const netz = await k.kern.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" }, { signal: k.signal });
    for (const kt of netz.kanten) {
      const pts: Vec3[] = [];
      for (let i = 0; i + 2 < kt.punkte.length; i += 3) pts.push([kt.punkte[i], kt.punkte[i + 1], kt.punkte[i + 2]]);
      if (pts.length >= 2) linien.push(pts);
    }
  }
  return { id: `${o.id}:${gruppe.map((e) => e.n).sort((a, b) => a - b).join(",")}`, pfad: handles[0], pfadKurven: handles.slice(1), linien };
}

async function objektAlsPfad(k: Kontext, objektId: string, klickPunkt?: Vec3, tag?: number): Promise<SweepPfad | null> {
  const o = k.zustand().szene.objekte.get(objektId);
  if (!o) return null;
  if (o.art === "kurve") {
    const netz = await k.kern.anfrage("tessellieren", { handle: o.handle, qualitaet: "vorschau" }, { signal: k.signal });
    const linien: Vec3[][] = [];
    for (const kt of netz.kanten) {
      const pts: Vec3[] = [];
      for (let i = 0; i + 2 < kt.punkte.length; i += 3) pts.push([kt.punkte[i], kt.punkte[i + 1], kt.punkte[i + 2]]);
      if (pts.length >= 2) linien.push(pts);
    }
    return { id: o.id, pfad: o.handle, pfadKurven: [], linien };
  }
  if (o.art === "skizze") return skizzenPfad(k, o, klickPunkt, tag);
  if (o.art === "koerper" && tag !== undefined) {
    const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
    const kante = info.kanten.find((e) => e.tag === tag);
    if (!kante) return null;
    if (kante.typ === "linie") {
      const a = anwenden(o.platzierung, kante.a), b = anwenden(o.platzierung, kante.b);
      if (laenge(minus(b, a)) < 1e-6) return null;
      const h = (await k.kern.anfrage("kurve", { def: { art: "linie", a, b } }, { signal: k.signal })).kurve;
      k.belegen(h);
      return { id: `${o.id}#${tag}`, pfad: h, pfadKurven: [], linien: [[a, b]] };
    }
    if (kante.typ === "kreis" && kante.kreis) {
      const m = o.platzierung;
      const a = anwenden(m, kante.a), b = anwenden(m, kante.b), mp = anwenden(m, kante.mitte);
      const offen = laenge(minus(a, b)) > 1e-4;
      const def = offen
        ? { art: "bogen3" as const, a, m: mp, b }
        : {
            art: "kreis" as const,
            mitte: anwenden(m, kante.kreis.mitte),
            normale: einheit(richtungAnwenden(m, kante.kreis.normale)),
            radius: kante.kreis.radius * laenge(richtungAnwenden(m, [1, 0, 0])),
          };
      const h = (await k.kern.anfrage("kurve", { def }, { signal: k.signal })).kurve;
      k.belegen(h);
      const netz = await k.kern.anfrage("tessellieren", { handle: h, qualitaet: "vorschau" }, { signal: k.signal });
      const linien = netz.kanten.map((kt) => {
        const pts: Vec3[] = [];
        for (let i = 0; i + 2 < kt.punkte.length; i += 3) pts.push([kt.punkte[i], kt.punkte[i + 1], kt.punkte[i + 2]]);
        return pts;
      }).filter((pts) => pts.length >= 2);
      return { id: `${o.id}#${tag}`, pfad: h, pfadKurven: [], linien };
    }
  }
  return null;
}

// ── Befehl: Austragen (Sweep) ─────────────────────────────────────────────────────────────────────────────────
async function sweepBefehl(k: Kontext) {
  const rs = await regionenAktuell();
  if (!rs.length)
    throw fehler(tr("Austragen (Sweep) braucht eine geschlossene gezeichnete Fläche als Profil und eine Kurve als Pfad."));

  // Vorauswahl auswerten: Profil (Region oder eindeutige Kurve/Skizze) und ggf. gleich eine offene Pfad-Kurve/-Skizze
  const auswahl = k.zustand().auswahl.objekte;
  let region: Region | undefined = rs.find((r) => auswahl.includes(r.id));
  if (!region) {
    for (const id of auswahl) {
      const ueber = rs.filter((r) => r.kurven.includes(id));
      if (ueber.length === 1) { region = ueber[0]; break; }
    }
  }
  let pfad: SweepPfad | null = null;
  if (region) {
    for (const id of auswahl) {
      if (id === region.id || region.kurven.includes(id)) continue;
      const p = await objektAlsPfad(k, id);
      if (p) { pfad = p; break; }
    }
  }
  if (!region) {
    region = await profilWaehlen(
      k,
      tr("Austragen (Sweep) braucht eine geschlossene gezeichnete Fläche als Profil."),
      tr("Geschlossene gezeichnete Fläche (Profil) anklicken"),
    );
  }

  let ecken: "eckig" | "rund" = "eckig";
  const schluessel = () => `${pfad?.id ?? ""}|${ecken}`;
  const rechnen = () =>
    k.kern.anfrage("sweep", { profil: region!.handle, pfad: pfad!.pfad, ...(pfad!.pfadKurven.length && { pfadKurven: pfad!.pfadKurven }), ecken }, { signal: k.signal });

  let vorschauFehler: string | null = null;
  const v = new Vorschau<string, Handle>(
    async () => {
      const r = await rechnen();
      k.belegen(r.koerper);
      return r.koerper;
    },
    (h) => k.freigeben(h),
  );
  let uebernimmt = false;
  v.onAenderung = (s) => {
    if (uebernimmt) return;
    vorschauKoerper.value = s.ergebnis ?? null;
    vorschauFehler = s.fehler ? (s.fehler instanceof Error ? s.fehler.message : String(s.fehler)) : null;
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    hilfslinien.value = [];
  });

  const aktualisieren = () => {
    vorschauFehler = null;
    hilfslinien.value = pfad ? pfad.linien : [];
    if (pfad) v.setze(schluessel());
    else {
      v.verwerfen();
      vorschauKoerper.value = null;
    }
  };
  aktualisieren();

  const frage = (): Omit<Anforderung, "beantworten"> => {
    const opt = (wert: string, name: string, an: boolean, hinweis: string) => ({ wert, name, hinweis, ...(an && { an: true }) });
    const gruppen: WahlGruppe[] = [
      {
        id: "ecken",
        name: tr("Ecken"),
        taste: "e",
        optionen: [
          opt("eckig", tr("eckig"), ecken === "eckig", tr("Gehrung an scharfen Pfad-Ecken")),
          opt("rund", tr("rund"), ecken === "rund", tr("Abgerundeter Übergang an scharfen Pfad-Ecken")),
        ],
      },
    ];
    const infoZeilen: InfoZeile[] = [];
    if (vorschauFehler) infoZeilen.push({ name: tr("Hinweis"), wert: vorschauFehler });
    const hinweis = !pfad
      ? tr("Pfad-Kurve, Skizzenzug oder Körperkante anklicken")
      : vorschauFehler
        ? tr`Austragen geht so nicht: ${vorschauFehler}`
        : tr("Austragen (Sweep) – Enter übernimmt, andere Pfad-Kurve anklicken zum Wechseln");
    return { hinweis, punkt: true, felder: [], gruppen, fertigErlaubt: !!pfad, info: infoZeilen };
  };

  for (;;) {
    await v.untaetig();
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "wahl":
        if (a.gruppe === "ecken" && (a.wert === "eckig" || a.wert === "rund")) {
          ecken = a.wert;
          aktualisieren();
        } else k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "punkt": {
        let neu: SweepPfad | null = null;
        if (a.punkt.objekt) neu = await objektAlsPfad(k, a.punkt.objekt, a.punkt.p, a.punkt.tag);
        // Fern-Fallback: nächste passende Kurve/Skizze zum angegebenen Punkt finden (nicht die Profil-Kurve selbst)
        if (!neu && k.quelle !== "nutzer") {
          let bestDist = Infinity, bestId: string | null = null;
          for (const o of k.zustand().szene.objekte.values()) {
            if (region.kurven.includes(o.id)) continue;
            if (o.art === "kurve") {
              const d = await k.kern.anfrage("messen", { a: { handle: o.handle }, b: { punkt: a.punkt.p } }, { signal: k.signal });
              if (d.abstand < bestDist) (bestDist = d.abstand), (bestId = o.id);
            } else if (o.art === "skizze") {
              const km = await skizzenKurven(k.kern, o);
              for (const h of km.values()) {
                const d = await k.kern.anfrage("messen", { a: { handle: h }, b: { punkt: a.punkt.p } }, { signal: k.signal });
                if (d.abstand < bestDist) (bestDist = d.abstand), (bestId = o.id);
              }
            }
          }
          if (bestId && bestDist <= 1e-3) neu = await objektAlsPfad(k, bestId, a.punkt.p);
        }
        if (!neu) {
          k.ablehnen(tr("Eine Kurve, einen Skizzenzug oder eine Körperkante als Pfad anklicken"));
          continue;
        }
        pfad = neu;
        aktualisieren();
        continue;
      }
      case "fertig": {
        if (!pfad) {
          k.ablehnen(tr("Zuerst eine Pfad-Kurve anklicken"));
          continue;
        }
        uebernimmt = true;
        await v.untaetig();
        let handle: Handle;
        if (v.passtZu(schluessel())) {
          handle = v.uebernehmen()!;
        } else {
          try {
            const r = await rechnen();
            k.belegen(r.koerper);
            handle = r.koerper;
          } catch (e) {
            uebernimmt = false;
            k.ablehnen(e instanceof Error ? e.message : String(e));
            continue;
          }
        }
        const z = k.zustand();
        const o = koerperObjekt(z, handle, tr("Sweep"));
        k.uebernehmen(tr("Austragen (Sweep)"), { szene: mitObjekt(z.szene, o), auswahl: nurDiese([o.id]) });
        return;
      }
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }
}

// ── Helfer für Körper teilen ──────────────────────────────────────────────────────────────────────────────────
function lokaleSchnittebene(o: Koerper, ebene: { punkt: Vec3; normale: Vec3 }): { punkt: Vec3; normale: Vec3 } {
  const m = o.platzierung, nw = ebene.normale;
  // n_w · (M y - p_w) = (M^T n_w) · (y - M^-1 p_w): exakt für jede starre, gespiegelte oder gleichmäßig skalierte Matrix
  const nLokal = einheit([
    m[0] * nw[0] + m[1] * nw[1] + m[2] * nw[2],
    m[4] * nw[0] + m[5] * nw[1] + m[6] * nw[2],
    m[8] * nw[0] + m[9] * nw[1] + m[10] * nw[2],
  ]);
  return { punkt: anwenden(invers(m), ebene.punkt), normale: nLokal };
}

function schnittEbeneLinien(ebene: { punkt: Vec3; normale: Vec3 }, box: { min: Vec3; max: Vec3 }): Vec3[][] {
  const n = einheit(ebene.normale);
  const mitte: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  const d = punkt(minus(ebene.punkt, mitte), n);
  const zentrum = plus(mitte, mal(n, d));
  const diag = Math.max(40, laenge(minus(box.max, box.min)) * 1.25);
  const halb = diag / 2;
  const basis: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = einheit(minus(basis, mal(n, punkt(basis, n))));
  const v = einheit(kreuz(n, u));
  const ecke = (a: number, b: number) => plus(plus(zentrum, mal(u, a * halb)), mal(v, b * halb));
  const spitze = plus(zentrum, mal(n, diag * 0.25));
  const fuss = (s: number) => plus(plus(zentrum, mal(n, diag * 0.17)), mal(u, s * diag * 0.05));
  return [
    [ecke(-1, -1), ecke(1, -1), ecke(1, 1), ecke(-1, 1), ecke(-1, -1)],
    [zentrum, spitze],
    [fuss(-1), spitze, fuss(1)],
  ];
}

function eindeutigerName(s: Szene, basis: string): string {
  const namen = new Set([...s.objekte.values()].map((o) => o.name));
  if (!namen.has(basis)) return basis;
  let n = 2;
  while (namen.has(`${basis} (${n})`)) n++;
  return `${basis} (${n})`;
}

function masseAmKoerper(s: Szene, id: string): string[] {
  return [...s.objekte.values()].filter((m) => m.art === "mass" && m.ziele.some((z) => z.objekt === id)).map((m) => m.id);
}

// ── Befehl: Körper teilen ─────────────────────────────────────────────────────────────────────────────────────
async function teilenBefehl(k: Kontext) {
  type EbenenWahl = "x" | "y" | "z" | "frei";
  type BehaltenWahl = "beide" | "unten" | "oben";
  interface SchnittEbene { punkt: Vec3; normale: Vec3; }

  const z0 = k.zustand();
  const objIds = [...new Set([...z0.auswahl.objekte, ...z0.auswahl.teile.map((t) => t.objekt)])];
  let freieEbene: SchnittEbene | null = null;
  for (const id of z0.auswahl.objekte) {
    const o = z0.szene.objekte.get(id);
    if (o?.art === "ebene") {
      const eb = (await ebenenAktuell(z0.szene)).get(o.id)?.ebene ?? o.ebene;
      freieEbene = { punkt: eb.ursprung, normale: einheit(eb.normale) };
      break;
    }
  }
  const alleKoerper = objIds.map((id) => z0.szene.objekte.get(id)).filter((o): o is Koerper => o?.art === "koerper");
  let ziele = alleKoerper.filter((o) => !o.gesperrt);
  if (alleKoerper.length > 0 && ziele.length === 0) throw fehler(tr("Gesperrt – nichts zu ändern"));
  if (ziele.length === 0) {
    const hatNetz = objIds.some((id) => z0.szene.objekte.get(id)?.art === "netz");
    if (hatNetz) throw fehler(tr("Für Netzkörper (STL) nutze „Netz schneiden“"));
    for (;;) {
      const a = await k.frage({ hinweis: tr("Körper zum Teilen anklicken"), punkt: true, felder: [], fertigErlaubt: false });
      if (a.art !== "punkt") {
        k.ablehnen(tr("Einen Körper anklicken"));
        continue;
      }
      let treffer: Koerper | undefined;
      if (a.punkt.objekt) {
        const o = k.zustand().szene.objekte.get(a.punkt.objekt);
        if (o?.art === "koerper") treffer = o;
        else if (o?.art === "netz") {
          k.ablehnen(tr("Für Netzkörper (STL) nutze „Netz schneiden“"));
          continue;
        }
      }
      if (!treffer && k.quelle !== "nutzer") {
        for (const o of k.zustand().szene.objekte.values()) {
          if (o.art !== "koerper") continue;
          const pLokal = anwenden(invers(o.platzierung), a.punkt.p);
          const d = await k.kern.anfrage("messen", { a: { handle: o.handle }, b: { punkt: pLokal } }, { signal: k.signal });
          if (d.abstand <= 1e-3 || d.innen) { treffer = o; break; }
        }
      }
      if (!treffer) {
        k.ablehnen(tr("Daneben – einen Körper anklicken"));
        continue;
      }
      if (treffer.gesperrt) {
        k.ablehnen(tr("Dieser Körper ist gesperrt"));
        continue;
      }
      ziele = [treffer];
      break;
    }
  }

  const box = await weltHuelle(k, ziele.map((o) => o.id));
  const mitte: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  const runden = (x: number) => Math.round(x * 1000) / 1000;
  let ebeneWahl: EbenenWahl = freieEbene ? "frei" : "z";
  let lage = ebeneWahl === "frei" ? 0 : runden(mitte[2]);
  let behalten: BehaltenWahl = "beide";

  const aktuelleEbene = (): SchnittEbene => {
    if (ebeneWahl === "frei" && freieEbene)
      return { punkt: plus(freieEbene.punkt, mal(freieEbene.normale, lage)), normale: freieEbene.normale };
    const achse = ebeneWahl === "x" ? 0 : ebeneWahl === "y" ? 1 : 2;
    const p: Vec3 = [...mitte];
    p[achse] = lage;
    return { punkt: p, normale: WELT_ACHSEN[ebeneWahl === "frei" ? "z" : ebeneWahl] };
  };

  type TeilErgebnis = { o: Koerper; r: Ergebnisse["teilen"] }[];
  const schluessel = () => {
    const e = aktuelleEbene();
    return `${e.punkt.join(",")}|${e.normale.join(",")}|${behalten}`;
  };
  const rechnen = async (): Promise<TeilErgebnis> => {
    const eb = aktuelleEbene();
    const aus: TeilErgebnis = [];
    const belegt: Handle[] = [];
    try {
      for (const o of ziele) {
        const r = await k.kern.anfrage("teilen", { koerper: o.handle, ebene: lokaleSchnittebene(o, eb) }, { signal: k.signal });
        for (const h of r.koerper) (k.belegen(h), belegt.push(h));
        aus.push({ o, r });
      }
      return aus;
    } catch (err) {
      for (const h of belegt) k.freigeben(h);
      throw err;
    }
  };
  const ergebnisFreigeben = (erg: TeilErgebnis) => {
    for (const x of erg) for (const h of x.r.koerper) k.freigeben(h);
  };

  let vorschauFehler: string | null = null;
  let vorschauTeile = 0;
  const v = new Vorschau<string, TeilErgebnis>(rechnen, ergebnisFreigeben);
  let uebernimmt = false;
  v.onAenderung = (s) => {
    if (uebernimmt) return;
    vorschauFehler = s.fehler ? (s.fehler instanceof Error ? s.fehler.message : String(s.fehler)) : null;
    if (!s.ergebnis) {
      vorschauTeile = 0;
      vorschauKoerper.value = null;
      vorschauMatrix.value = EINS;
      return;
    }
    let anzahl = 0;
    let einzel: { h: Handle; m: typeof EINS } | null = null;
    for (const { o, r } of s.ergebnis) {
      r.koerper.forEach((h, i) => {
        if (behalten === "beide" || r.seiten[i] === behalten) {
          anzahl++;
          if (anzahl === 1) einzel = { h, m: o.platzierung };
          else einzel = null;
        }
      });
    }
    vorschauTeile = anzahl;
    if (behalten !== "beide" && einzel) {
      vorschauKoerper.value = (einzel as { h: Handle; m: typeof EINS }).h;
      vorschauMatrix.value = (einzel as { h: Handle; m: typeof EINS }).m;
    } else {
      vorschauKoerper.value = null;
      vorschauMatrix.value = EINS;
    }
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    vorschauMatrix.value = EINS;
    hilfslinien.value = [];
  });

  const aktualisieren = () => {
    vorschauFehler = null;
    hilfslinien.value = schnittEbeneLinien(aktuelleEbene(), box);
    v.setze(schluessel());
  };
  aktualisieren();

  const frage = (): Omit<Anforderung, "beantworten"> => {
    const opt = (wert: string, name: string, an: boolean, hinweis?: string) => ({ wert, name, ...(hinweis && { hinweis }), ...(an && { an: true }) });
    const gruppen: WahlGruppe[] = [
      {
        id: "ebene",
        name: tr("Schnittebene"),
        taste: "e",
        optionen: [
          opt("x", tr("quer zu X"), ebeneWahl === "x"),
          opt("y", tr("quer zu Y"), ebeneWahl === "y"),
          opt("z", tr("quer zu Z"), ebeneWahl === "z"),
          ...(freieEbene ? [opt("frei", tr("Gewählte Ebene"), ebeneWahl === "frei")] : []),
        ],
      },
      {
        id: "behalten",
        name: tr("Behalten"),
        taste: "b",
        optionen: [
          opt("beide", tr("beide Seiten"), behalten === "beide", tr("Beide Hälften als eigene Körper behalten")),
          opt("unten", tr("unten"), behalten === "unten", tr("Nur die Seite gegen den Pfeil behalten")),
          opt("oben", tr("oben"), behalten === "oben", tr("Nur die Seite in Pfeilrichtung behalten")),
        ],
      },
    ];
    const felder: Feld[] = [
      { id: "lage", name: ebeneWahl === "frei" ? tr("Versatz") : tr("Lage"), einheit: "mm", wert: lage, schritt: 1 },
    ];
    const infoZeilen: InfoZeile[] = [];
    if (vorschauTeile > 0 && !vorschauFehler) infoZeilen.push({ name: tr("Ergebnis"), wert: tr`${vorschauTeile} Teile` });
    if (vorschauFehler) infoZeilen.push({ name: tr("Hinweis"), wert: vorschauFehler });
    const ortText = ebeneWahl === "frei" ? tr("gewählter Ebene") : tr`quer zu ${ebeneWahl.toUpperCase()} (${lage.toLocaleString(gebiet(), { maximumFractionDigits: 3 })} mm)`;
    const hinweis = vorschauFehler
      ? tr`Teilen geht so nicht: ${vorschauFehler}`
      : tr`Teilen an ${ortText} – Enter teilt, Konstruktionsebene oder ebene Fläche anklicken`;
    return { hinweis, punkt: true, felder, gruppen, fertigErlaubt: true, info: infoZeilen };
  };

  for (;;) {
    await v.untaetig();
    const a: Antwort = await k.frage(frage());
    switch (a.art) {
      case "wahl":
        if (a.gruppe === "ebene" && (a.wert === "x" || a.wert === "y" || a.wert === "z" || (a.wert === "frei" && freieEbene))) {
          ebeneWahl = a.wert;
          lage = a.wert === "frei" ? 0 : runden(mitte[a.wert === "x" ? 0 : a.wert === "y" ? 1 : 2]);
          aktualisieren();
        } else if (a.gruppe === "behalten" && (a.wert === "beide" || a.wert === "unten" || a.wert === "oben")) {
          behalten = a.wert;
          aktualisieren();
        } else k.ablehnen(tr`„${a.gruppe ?? ""}=${a.wert}“ gibt es hier nicht`);
        continue;
      case "werte": {
        const w = a.werte[0];
        if (w === undefined || !Number.isFinite(w)) continue;
        lage = w;
        aktualisieren();
        continue;
      }
      case "feld":
        if (a.feld === "lage" && typeof a.wert === "number" && Number.isFinite(a.wert)) {
          lage = a.wert;
          aktualisieren();
        } else k.ablehnen(tr`Feld „${a.feld}“ passt hier nicht`);
        continue;
      case "punkt": {
        if (a.punkt.objekt) {
          const o = k.zustand().szene.objekte.get(a.punkt.objekt);
          if (o?.art === "ebene") {
            const eb = (await ebenenAktuell(k.zustand().szene)).get(o.id)?.ebene ?? o.ebene;
            freieEbene = { punkt: eb.ursprung, normale: einheit(eb.normale) };
            ebeneWahl = "frei";
            lage = 0;
            aktualisieren();
            continue;
          }
          if (o?.art === "koerper" && a.punkt.tag !== undefined) {
            const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
            const f = info.flaechen.find((x) => x.tag === a.punkt.tag && x.typ === "eben" && x.ebene);
            if (f?.ebene) {
              freieEbene = {
                punkt: anwenden(o.platzierung, f.ebene.ursprung),
                normale: einheit(richtungAnwenden(o.platzierung, f.ebene.normale)),
              };
              ebeneWahl = "frei";
              lage = 0;
              aktualisieren();
              continue;
            }
          }
        }
        // Sonstiger Punkt setzt bei X/Y/Z direkt die Lage auf diesen Punkt
        if (ebeneWahl !== "frei") {
          lage = runden(a.punkt.p[ebeneWahl === "x" ? 0 : ebeneWahl === "y" ? 1 : 2]);
          aktualisieren();
          continue;
        }
        k.ablehnen(tr("Konstruktionsebene, ebene Fläche oder Punkt anklicken"));
        continue;
      }
      case "fertig": {
        uebernimmt = true;
        await v.untaetig();
        let erg: TeilErgebnis;
        if (v.passtZu(schluessel())) {
          erg = v.uebernehmen()!;
        } else {
          try {
            erg = await rechnen();
          } catch (e) {
            uebernimmt = false;
            k.ablehnen(e instanceof Error ? e.message : String(e));
            continue;
          }
        }
        const z = k.zustand();
        let s = z.szene;
        const neueIds: string[] = [];
        const weg: string[] = [];
        // Zuerst alle neuen Teile anlegen, dann erst die Originale (und ihre Maße) entfernen –
        // so bleibt eine Gruppe erhalten, in der das Original allein lag!
        for (const { o, r } of erg) {
          const gehalten: number[] = [];
          r.koerper.forEach((h, i) => {
            if (behalten === "beide" || r.seiten[i] === behalten) gehalten.push(i);
            else k.freigeben(h);
          });
          let nr = 1;
          for (const i of gehalten) {
            const basisName = gehalten.length === 1 ? o.name : `${o.name} ${nr++}`;
            const neu = { ...flach(o, { handle: r.koerper[i], historien: [r.historien[i]] }), id: neueId(), name: eindeutigerName(s, basisName) };
            s = mitObjekt(s, neu);
            neueIds.push(neu.id);
          }
          weg.push(o.id, ...masseAmKoerper(s, o.id));
        }
        s = ohneObjekte(s, weg);
        k.uebernehmen(tr("Körper teilen"), { szene: s, auswahl: nurDiese(neueIds) });
        meldung.value = { text: tr`${neueIds.length} Teile angelegt`, art: "info" };
        return;
      }
      default:
        k.ablehnen(tr("Diese Eingabe passt hier nicht"));
    }
  }
}

// ── Entformungsschräge / Flächen neigen (bearbeiten.schraege) ────────────────────────────────────────────
export const SCHRAEGE_ID = "bearbeiten.schraege";

async function schraegeBefehl(k: Kontext) {
  const z0 = k.zustand();
  const par = k.parameter as
    | {
        flaechen?: { objekt: string; tag: number }[];
        winkel?: number;
        richtung?: "oben" | "unten" | "x" | "y" | "z";
        neutral?: { objekt: string; tag: number };
      }
    | undefined;

  let objektId: string | null = null;
  const gewaehlt = new Set<number>();
  const startTeile = par?.flaechen ?? z0.auswahl.teile.filter((t) => t.art === "flaeche").map((t) => ({ objekt: t.objekt, tag: t.tag }));
  for (const t of startTeile) {
    const o = z0.szene.objekte.get(t.objekt);
    if (o?.art !== "koerper" || o.gesperrt) continue;
    if (objektId && objektId !== o.id) continue;
    objektId = o.id;
    gewaehlt.add(t.tag);
  }

  while (!objektId || !gewaehlt.size) {
    const r = await k.frage({
      hinweis: tr("Flächen eines Körpers zum Neigen anklicken, dann Enter"),
      punkt: true,
      felder: [],
      fertigErlaubt: gewaehlt.size > 0,
      fang: [],
    });
    if (r.art === "fertig") break;
    if (r.art !== "punkt") continue;
    const o = r.punkt.objekt ? k.zustand().szene.objekte.get(r.punkt.objekt) : undefined;
    if (!o || o.art !== "koerper" || r.punkt.tag === undefined) {
      k.ablehnen(tr("Eine Fläche eines Körpers anklicken"));
      continue;
    }
    if (o.gesperrt) {
      k.ablehnen(tr("Dieser Körper ist gesperrt"));
      continue;
    }
    if (objektId && objektId !== o.id) {
      k.ablehnen(tr("Bitte Flächen desselben Körpers wählen"));
      continue;
    }
    objektId = o.id;
    if (gewaehlt.has(r.punkt.tag)) gewaehlt.delete(r.punkt.tag);
    else gewaehlt.add(r.punkt.tag);
  }
  if (!objektId || !gewaehlt.size) throw fehler(tr("Mindestens eine Fläche zum Neigen wählen"));

  const koerperObj = k.zustand().szene.objekte.get(objektId) as Koerper;
  const info = await k.kern.anfrage("info", { handle: koerperObj.handle }, { signal: k.signal });
  let winkel = par?.winkel ?? 3;
  let richtungWahl: "z" | "x" | "y" = par?.richtung === "x" ? "x" : par?.richtung === "y" ? "y" : "z";
  let umgekehrt = par?.richtung === "unten";
  let neutralEbene: { punkt: Vec3; normale: Vec3 } | null = null;
  if (par?.neutral) {
    const nf = info.flaechen.find((f) => f.tag === par.neutral!.tag && f.typ === "eben" && f.ebene);
    if (nf?.ebene) neutralEbene = { punkt: nf.ebene.ursprung, normale: nf.ebene.normale };
  }

  const aktuelleParameter = () => {
    const vz = umgekehrt ? -1 : 1;
    const n: Vec3 = richtungWahl === "x" ? [vz, 0, 0] : richtungWahl === "y" ? [0, vz, 0] : [0, 0, vz];
    const p: Vec3 =
      richtungWahl === "x"
        ? [umgekehrt ? info.max[0] : info.min[0], 0, 0]
        : richtungWahl === "y"
          ? [0, umgekehrt ? info.max[1] : info.min[1], 0]
          : [0, 0, umgekehrt ? info.max[2] : info.min[2]];
    const ebene = neutralEbene ?? { punkt: p, normale: n };
    const richtung = neutralEbene ? mal(neutralEbene.normale, vz) : n;
    return { flaechen: [...gewaehlt], richtung, ebene, winkel };
  };

  const rechnen = async (): Promise<Ergebnisse["entformen"]> => {
    const r = await k.kern.anfrage("entformen", { koerper: koerperObj.handle, ...aktuelleParameter() }, { signal: k.signal });
    k.belegen(r.koerper);
    return r;
  };
  const v = new Vorschau<string, Ergebnisse["entformen"]>(rechnen, (r) => k.freigeben(r.koerper));
  let uebernimmt = false;
  let vorschauFehler: string | null = null;
  v.onAenderung = (s) => {
    if (uebernimmt) return;
    vorschauFehler = s.fehler ? (s.fehler instanceof Error ? s.fehler.message : String(s.fehler)) : null;
    if (s.ergebnis) {
      vorschauKoerper.value = s.ergebnis.koerper;
      vorschauMatrix.value = koerperObj.platzierung;
      vorschauErsetztListe.value = [koerperObj.id];
    } else {
      vorschauKoerper.value = null;
      vorschauErsetztListe.value = [];
    }
  };
  k.amEnde(() => {
    v.verwerfen();
    vorschauKoerper.value = null;
    vorschauErsetztListe.value = [];
    vorschauMatrix.value = EINS;
  });

  const schluessel = () => `${winkel}|${richtungWahl}|${umgekehrt}|${neutralEbene?.punkt.join(",") ?? ""}`;
  if (par?.winkel !== undefined) {
    const erg = await rechnen();
    const z = k.zustand();
    const o = z.szene.objekte.get(koerperObj.id) as Koerper | undefined;
    if (!o || o.art !== "koerper") return;
    const neu = flach(o, { handle: erg.koerper, historien: [erg.historie] });
    uebernimmt = true;
    k.uebernehmen(tr`Schräge ${winkel}°`, { szene: mitObjekt(z.szene, neu), auswahl: nurDiese([o.id]) });
    return;
  }

  v.setze(schluessel());
  for (;;) {
    const r = await k.frage({
      hinweis: vorschauFehler ? tr`Schräge: ${vorschauFehler}` : tr("Winkel in Grad tippen (Tab = Richtung drehen), Enter übernimmt"),
      punkt: false,
      felder: [{ id: "Winkel", name: tr("Winkel"), einheit: "°", wert: winkel, min: -85, max: 85 }],
      fertigErlaubt: true,
      gruppen: [
        {
          id: "achse",
          name: tr("Zugrichtung"),
          taste: "a",
          optionen: [
            { wert: "z", name: "Z", an: richtungWahl === "z" },
            { wert: "x", name: "X", an: richtungWahl === "x" },
            { wert: "y", name: "Y", an: richtungWahl === "y" },
          ],
        },
        {
          id: "seite",
          name: tr("Richtung"),
          taste: "Tab",
          optionen: [
            { wert: "oben", name: tr("normal"), an: !umgekehrt },
            { wert: "unten", name: tr("umgekehrt"), an: umgekehrt },
          ],
        },
      ],
    });
    if (r.art === "wahl") {
      if (r.gruppe === "achse") richtungWahl = r.wert === "x" ? "x" : r.wert === "y" ? "y" : "z";
      else if (r.gruppe === "seite") umgekehrt = r.wert === "unten" ? true : r.wert === "oben" ? false : !umgekehrt;
      v.setze(schluessel());
      continue;
    }
    if (r.art === "werte" && r.werte[0] !== undefined) {
      winkel = r.werte[0];
      v.setze(schluessel());
    } else if (r.art !== "fertig") continue;
    await v.untaetig();
    const erg = v.passtZu(schluessel()) ? v.uebernehmen()! : await rechnen();
    const z = k.zustand();
    const o = z.szene.objekte.get(koerperObj.id) as Koerper | undefined;
    if (!o || o.art !== "koerper") return;
    uebernimmt = true;
    const neu = flach(o, { handle: erg.koerper, historien: [erg.historie] });
    k.uebernehmen(tr`Schräge ${winkel}°`, { szene: mitObjekt(z.szene, neu), auswahl: nurDiese([o.id]) });
    return;
  }
}

let angemeldet = false;
export function formenAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(DREHEN_KOERPER_ID, drehenKoerper);
  ausfuehrungSetzen(LOFT_ID, loftBefehl);
  ausfuehrungSetzen(SWEEP_ID, sweepBefehl);
  ausfuehrungSetzen(TEILEN_ID, teilenBefehl);
  ausfuehrungSetzen(SCHRAEGE_ID, schraegeBefehl);
  stuecklisteAnmelden();
  baugruppeAnmelden();
  zeichnungAnmelden();
  vollcadFormenAnmelden();
  normteileBauAnmelden();
  blechAnmelden();
  freiformBefehleAnmelden();
}
