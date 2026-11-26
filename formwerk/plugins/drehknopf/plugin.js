// Drehknopf – mitgeliefertes Formwerk-Plugin. Eine Datei, keine Importe: sie läuft in der Zelle
// des Plugins und sieht von Formwerk nur das SDK `fw` und während eines Baus den Kern. Bis 1.2 war das eingebauter Code
// (src/erzeuger/drehknopf/*, src/werkzeuge/knopfplan.ts, src/werkzeuge/drehknopf.ts, src/daten/wellen.ts); Art
// „drehknopf“, Version 2, Befehl „bauteile.drehknopf“ (Taste K), Parameter, Pläne, Dialog und Geometrie sind dieselben –
// alte Projekte rechnen unverändert. Die Migration v1 → v2 (0.8-Profil-Schnappschuss) bleibt im Kern
// (src/daten/migration.ts drehknopfMigrieren).
//
// Drehknopf-Fabrik (seit 0.8.0, seit 0.8.6 ohne Druckerprofil):
// - Vorlagen Eurorack S/M/L, Pedal oder frei; Wellen D 6, Rändel 18/24 oder gemessen; Rippen, Zeiger (Kerbe oben oder
//   Schürzenlinie), Mutter-Tasche, Lage eingebacken (Fuß oder Kopf unten), Serie (N Teile mit EINEM gemeinsamen Körper).
// - Lochmaß = Nenn + Basis + Passung, Basis = Zugabe (Startwert 0,2) + Sitz der Welle. Rillentiefe, Zeigerbreite und
//   Kerbentiefe sind Parameter mit Startwert; Höhen gelten wie eingegeben (kein Schichtraster); die Linienregeln (Nut,
//   Steg, Mindestwand) rechnen mit der festen Linie 0,45.
// - normalisieren(p): Vorlage und Welle setzen beim WECHSEL ihre Werte (vorlageAngewandt/welleAngewandt merken, was
//   zuletzt eingesetzt wurde), die Schürze folgt dem Ø (durchmesserAngewandt), ohne Schürze wird die Schürzenlinie zur
//   Kerbe oben. Getippte Werte bleiben, bis wieder eine andere Vorlage gewählt wird.
// - Dialog: feste Parameter ohne Grenzen im Schema (die prüft der Plan, wie bisher), fragen(p) liefert die Grenzen der
//   Felder, blendet aus, was nicht gilt, und sperrt Optionen mit Grund (Vorlage S mit rundem Dach …).
// Bauen: Hülle = Drehkörper der Kontur · Bohrwerkzeug = Drehkörper des Bohrprofils − Schlüsselprisma (EIN Werkzeug im
// Teil-Cache) · n Rillen = ein Drehkörper an (c, 0), je Rille eine einbacken-Kopie · Zeiger = Quader → EIN Boolean, dann
// die Lage als Drehung (x, −y, H − z) eingebacken (keine Spiegelung). Alle Werkzeuge kommen aus dem Teil-Cache des Laufs.
/** @typedef {import("../formwerk").Formwerk} Formwerk */

// ── Daten (Maße in mm) ─────────────────────────────────────────────────────────────────────────────────────────
// Datenblattwerte und unbelegte Vorgaben sind getrennt; alle Zeilen sind Startwerte, keine Druck- oder Passungsfreigabe.
// `flaeche`: Abstand Flachseite ↔ Gegenseite (Ø = rundes Pressloch); `frei`: L − LB; `sitz`: auf den Ø, Teil der Basis.
// Sitz und Taschentiefe braucht auch die Migration im Kern (src/daten/migration.ts) – scripts/migration-test.ts hält sie gleich.

export const WELLEN = Object.freeze({
  d6: Object.freeze({ id: "d6", name: "D 6", durchmesser: 6, flaeche: 4.5, dLaenge: 7, fase: 0.5, frei: 10, sitz: 0, zeigerwinkel: 0, winkelBelegt: false, quelle: "Bourns PEC11R, Zeichnung: Ø6, Fläche 4,5, F=7, C=0,5, L=15/LB=5; Same Sky PTN09X", unsicher: "Zeigerwinkel unbelegt; an der Welle prüfen" }),
  t18: Object.freeze({ id: "t18", name: "Rändel 18 Z", durchmesser: 6, flaeche: 6, dLaenge: 7, fase: 0.5, frei: 10, sitz: -0.3, zeigerwinkel: 0, winkelBelegt: false, quelle: "Alpha 9 mm / Thonk T18, 18 Zähne, Ø6, L=15/LB=5", unsicher: "Fase 0,5 und Pressloch −0,30 sind Startannahmen; keine modellierten Zähne" }),
  t24: Object.freeze({ id: "t24", name: "Rändel 24 Z ¼ Zoll", durchmesser: 6.35, flaeche: 6.35, dLaenge: 7, fase: 0.5, frei: 10, sitz: -0.3, zeigerwinkel: 0, winkelBelegt: false, quelle: "CTS fine knurl 24 / Davies 1900H, ¼ Zoll = 6,35", unsicher: "Fase, freie Länge und Pressloch sind Startannahmen; konkrete Welle nachmessen" }),
  gemessen: Object.freeze({ id: "gemessen", name: "gemessen", durchmesser: 6, flaeche: 4.5, dLaenge: 7, fase: 0.5, frei: 10, sitz: 0, zeigerwinkel: 0, winkelBelegt: false, quelle: "Benutzermessung; Vorgaben wie D 6", unsicher: "Ohne Eingabe keine tatsächliche Messung" }),
});
export const KNOPF_VORLAGEN = Object.freeze({
  s: Object.freeze({ durchmesser: 10, hoehe: 11, schuerzeDurchmesser: 0, schuerzeHoehe: 0, rippen: 15, welle: "t18", quelle: "Vorlage S: Thonk Stubby T18 Ø9,85×11; Ø10 gerundet" }),
  m: Object.freeze({ durchmesser: 12, hoehe: 16, schuerzeDurchmesser: 14.5, schuerzeHoehe: 2.5, rippen: 18, welle: "d6", quelle: "Vorlage M: Rogan PT-1S, Schürze Ø14,5, Höhe nach sdiy.info ≈16" }),
  l: Object.freeze({ durchmesser: 20, hoehe: 16, schuerzeDurchmesser: 24, schuerzeHoehe: 3, rippen: 24, welle: "d6", quelle: "Vorlage L: RS PRO Ø20×17; Höhe/Schürze Entwurfsvorgabe" }),
  pedal: Object.freeze({ durchmesser: 25, hoehe: 16, schuerzeDurchmesser: 0, schuerzeHoehe: 0, rippen: 30, welle: "t18", quelle: "Vorlage Pedal: Entwurfsvorgabe Ø25×16" }),
});
export const WELLEN_MUTTER = Object.freeze({ gewinde: "M7×0,75", sw: 10, swToleranz: 0.5, hoehe: 2, scheibeDurchmesser: 12, scheibeHoehe: 0.5, quelle: "Bourns PEC11R, Mutter/Scheibe" });
export const KNOPF_TASCHEN = Object.freeze({
  keine: Object.freeze({ durchmesser: 0, tiefe: 0, quelle: "keine Tasche" }),
  rogan: Object.freeze({ durchmesser: 10.4, tiefe: 2.3, quelle: "Rogan PT-1S, Senkung Ø10,4×2,3" }),
  m7: Object.freeze({ durchmesser: 12.5, tiefe: 2.5, quelle: "M7-Mutter ganz, Entwurf einschließlich Scheibe/Freiraum" }),
});

// Startwerte (Kopie aus src/daten/startwerte.ts, dieselben Pfade; scripts/knopfplan-test.ts hält sie gleich)
export const STARTWERTE = Object.freeze({
  zugabe: Object.freeze({ loch: 0.2 }), // Ø, Lochzugabe
  spiel: Object.freeze({ knopfStufe: 0.1 }), // Ø, Passungsstufen fester/lockerer
  grenze: Object.freeze({ wand: 0.9 }), // dünnste sichere Wand (2 Linien à 0,45)
  hoehe: Object.freeze({ knopfKerbe: 0.8 }), // Tiefe der Zeigerkerbe
  linie: Object.freeze({ rille: 0.5, zeigerBreite: 0.9 }), // Rillentiefe, Breite des Zeigers
});

// ── Mathe (Kopien der Kern-Helfer: werkzeuge/mathe.ts, werkzeuge/drehprofil.ts) ──────────────────────────────────

const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mal = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const laenge = (a) => Math.hypot(a[0], a[1], a[2]);
const einheit = (a) => {
  const l = laenge(a);
  return l > 1e-12 ? mal(a, 1 / l) : [0, 0, 0];
};
export const EINS = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export const verschiebung = (d) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
const istEins = (m) => m.every((v, i) => Math.abs(v - EINS[i]) < 1e-12);
// a · b (erst b, dann a anwenden), spaltenweise 4×4
export function matMal(a, b) {
  const r = new Array(16).fill(0);
  for (let s = 0; s < 4; s++) for (let z = 0; z < 4; z++) for (let i = 0; i < 4; i++) r[s * 4 + z] += a[i * 4 + z] * b[s * 4 + i];
  return r;
}
const ohneMinusNull = (m) => m.map((v) => (v === 0 ? 0 : v)); // −0 → 0
// sin/cos in Grad – bei Vielfachen von 90° exakt 0/±1
function sinCos(grad) {
  const g = ((grad % 360) + 360) % 360;
  if (g === 0) return [0, 1];
  if (g === 90) return [1, 0];
  if (g === 180) return [0, -1];
  if (g === 270) return [-1, 0];
  const r = (g * Math.PI) / 180;
  return [Math.sin(r), Math.cos(r)];
}
// Drehung um `achse` (wird normiert) um `grad` (rechte Hand) durch den Ursprung (Rodrigues)
export function drehung(achse, grad) {
  if (!(laenge(achse) > 1e-12)) throw new Error("Drehachse hat keine Richtung");
  const [x, y, z] = einheit(achse);
  const [s, c] = sinCos(grad);
  const t = 1 - c;
  // spaltenweise: Spalte j = Bild des Einheitsvektors e_j
  const m = [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
  return ohneMinusNull(m);
}

// Drehprofile in (r, z): { start: [r, z], segmente: [{ art: "linie", nach } | { art: "bogen", ueber, nach }] } –
// geschlossen: endet das letzte Segment nicht am Start, schließt eine Strecke
const PUNKT_GLEICH = 1e-9; // mm: Endpunkt = Startpunkt
const DREHEN_ACHSE = 1e-7; // mm: ab da liegt ein Profilpunkt „auf der Achse“ (Precision::Confusion des Kerns)

// Kreis durch drei Punkte: Mitte, Radius und die Winkel bei a und b (bis > von gegen den Uhrzeigersinn)
export function bogenDurch(a, m, b) {
  const [ax, ay] = a, [bx, by] = m, [cx, cy] = b;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const massstab = Math.max(1, Math.abs(ax), Math.abs(ay), Math.abs(bx), Math.abs(by), Math.abs(cx), Math.abs(cy));
  if (!(Math.abs(d) > 1e-12 * massstab * massstab)) return null; // auf einer Geraden oder doppelt
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const radius = Math.hypot(ax - ux, ay - uy);
  const von = Math.atan2(ay - uy, ax - ux);
  const gegen = (p) => (((Math.atan2(p[1] - uy, p[0] - ux) - von) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const wm = gegen(m), wb = gegen(b);
  return { mitte: [ux, uy], radius, von, bis: wm < wb ? von + wb : von - (2 * Math.PI - wb) };
}
// Kleinstes r auf dem Bogen (der Bogen kann über die Ecke bei Winkel π hinausreichen)
function bogenMinR(g) {
  const lo = Math.min(g.von, g.bis), hi = Math.max(g.von, g.bis);
  const k = Math.ceil((lo - Math.PI) / (2 * Math.PI));
  const ueberPi = Math.PI + 2 * Math.PI * k <= hi;
  const ende = Math.min(g.mitte[0] + g.radius * Math.cos(g.von), g.mitte[0] + g.radius * Math.cos(g.bis));
  return ueberPi ? g.mitte[0] - g.radius : ende;
}
// Segmente mit ausdrücklichem Schluss (Strecke zurück zum Start, falls nötig)
function geschlossen(p) {
  const letzter = p.segmente.at(-1)?.nach ?? p.start;
  const zu = Math.hypot(letzter[0] - p.start[0], letzter[1] - p.start[1]) <= PUNKT_GLEICH;
  return zu ? [...p.segmente] : [...p.segmente, { art: "linie", nach: p.start }];
}
// Grund, warum das Profil nicht geht – oder null (r ≥ 0 auch im Inneren der Bögen, endlich, keine Länge 0, ≥ 3 Kanten)
function drehprofilPruefen(p) {
  const segs = geschlossen(p);
  if (segs.length < 2 || (segs.length < 3 && segs.every((s) => s.art === "linie"))) return "Drehprofil: mindestens drei Kanten (oder ein Bogen und eine Strecke)";
  let a = p.start;
  const pruefen = (q, was) => {
    if (!q.every(Number.isFinite)) return `Drehprofil: ${was} ist keine endliche Zahl`;
    if (q[0] < -DREHEN_ACHSE) return `Drehprofil: ${was} liegt mit r = ${q[0]} jenseits der Achse (r ≥ 0)`;
    return null;
  };
  const s0 = pruefen(a, "Start");
  if (s0) return s0;
  for (const [i, s] of segs.entries()) {
    const f = pruefen(s.nach, `Punkt ${i + 1}`) ?? (s.art === "bogen" ? pruefen(s.ueber, `Bogenpunkt ${i + 1}`) : null);
    if (f) return f;
    if (Math.hypot(s.nach[0] - a[0], s.nach[1] - a[1]) <= PUNKT_GLEICH) return `Drehprofil: Segment ${i + 1} hat die Länge 0`;
    if (s.art === "bogen") {
      const g = bogenDurch(a, s.ueber, s.nach);
      if (!g) return `Drehprofil: Bogen ${i + 1} ist entartet (drei Punkte auf einer Geraden)`;
      if (bogenMinR(g) < -DREHEN_ACHSE) return `Drehprofil: Bogen ${i + 1} reicht über die Achse (r < 0)`;
    }
    a = s.nach;
  }
  return null;
}
// Radien nahe der Achse genau auf 0, Schluss ausdrücklich
function drehprofilNormalisieren(p) {
  const n = (q) => [Math.abs(q[0]) <= DREHEN_ACHSE ? 0 : q[0], q[1]];
  return { start: n(p.start), segmente: geschlossen(p).map((s) => (s.art === "linie" ? { art: "linie", nach: n(s.nach) } : { art: "bogen", ueber: n(s.ueber), nach: n(s.nach) })) };
}
// ∮ r² dz über das geschlossene Profil (Satz von Green; gegen den Uhrzeigersinn positiv)
function ringIntegral(p) {
  let summe = 0;
  let a = p.start;
  for (const s of geschlossen(p)) {
    if (s.art === "linie") {
      const [r0, z0] = a, [r1, z1] = s.nach;
      summe += ((z1 - z0) * (r0 * r0 + r0 * r1 + r1 * r1)) / 3;
    } else {
      const g = bogenDurch(a, s.ueber, s.nach);
      if (!g) throw new Error("Drehprofil: entarteter Bogen");
      const [cr] = g.mitte, R = g.radius;
      // Stammfunktion von (cr + R cos t)² · R cos t
      const F = (t) => {
        const sn = Math.sin(t), cs = Math.cos(t);
        return R * (cr * cr * sn + cr * R * (t + sn * cs) + R * R * (sn - (sn * sn * sn) / 3));
      };
      summe += F(g.bis) - F(g.von);
    }
    a = s.nach;
  }
  return summe;
}
// Volumen des Drehkörpers (mm³, Pappus) über `winkel` Grad – Testorakel und Hüll-Info
export const pappusVolumen = (p, winkel = 360) => Math.PI * Math.abs(ringIntegral(p)) * (winkel / 360);

// ── Planer (rein, ohne Kern) ───────────────────────────────────────────────────────────────────────────────────

// Feste Linienregeln (Startwerte): eine Linie 0,45 – Mindestwand = Steg = 2 Linien (0,9), Nut ≥ 1,5 Linien
export const LINIE = STARTWERTE.grenze.wand / 2;
export const MIN_WAND = STARTWERTE.grenze.wand;
export const DECKEL_MIN = 1.5; // Deckel über der Dachspitze ≥ max(1,5; 4 Schichten 0,8)
export const PASSUNG_STUFE = STARTWERTE.spiel.knopfStufe; // Passung fester/lockerer: ±0,1 auf den Ø
// Serie: Reihen etwas breiter als tief (Spalten = ⌈√(n · 1,2)⌉, 8 Knöpfe → 4 × 2)
export const SERIE_BREITE = 1.2;
export const NAHT_ABSTAND = 0.3;
// Werkzeuge: offene Enden 0,5 nach außen (keine Berührflächen); Passflächen bleiben exakt
export const OFFEN_UEBERSTAND = 0.5;

export function rillenMasse(d, t, n) {
  const r = d / 2, radius = Math.PI * d / (4 * n), mitte = r + radius - t;
  const nut = mitte > 0 ? 2 * r * Math.acos(Math.max(-1, Math.min(1, (r * r + mitte * mitte - radius * radius) / (2 * r * mitte)))) : 0;
  return { radius, mitte, nut, steg: Math.PI * d / n - nut };
}
export function rippenMaximum(d, t, b) {
  let max = 0;
  // Nut+Steg ≥ 3,5b liefert eine sichere endliche Obergrenze, auch für freie Ø
  for (let n = 3; n <= Math.floor(Math.PI * d / (3.5 * b)); n++) {
    const m = rillenMasse(d, t, n);
    if (t <= m.radius + 1e-9 && m.nut >= 1.5 * b - 1e-9 && m.steg >= 2 * b - 1e-9) max = n;
  }
  return max;
}
export function knopfVorgaben(vorlage = "m") {
  const v = KNOPF_VORLAGEN[vorlage], w = WELLEN[v.welle];
  return {
    vorlage, durchmesser: v.durchmesser, hoehe: v.hoehe, oben: "rund", obenMass: 1,
    schuerze: v.schuerzeDurchmesser ? "fase" : "keine", schuerzeDurchmesser: v.schuerzeDurchmesser, schuerzeHoehe: v.schuerzeHoehe,
    welle: w.id, wellenDurchmesser: w.durchmesser, dFlaeche: w.flaeche, dLaenge: w.dLaenge, wellenFase: w.fase, welleFrei: w.frei, abstand: 1,
    tasche: "keine", taschenDurchmesser: 0, taschenTiefe: 0, passung: 0, zugabe: STARTWERTE.zugabe.loch,
    griff: "rippen", rillenTiefe: STARTWERTE.linie.rille, rippen: v.rippen,
    zeiger: "oben", zeigerwinkel: w.zeigerwinkel, zeigerBreite: STARTWERTE.linie.zeigerBreite, kerbenTiefe: STARTWERTE.hoehe.knopfKerbe,
    lage: "auto", anzahl: 1, serienAbstand: 5,
  };
}
const linien = (punkte) => ({ start: punkte[0], segmente: punkte.slice(1).map((nach) => ({ art: "linie", nach })) });
// Zahl kurz und deutsch („6,2“, „0,675“)
export const textZahl = (x) => String(Math.round(x * 1000) / 1000).replace(".", ",");
const r9 = (x) => Math.round(x * 1e9) / 1e9;

// Lochmaß = Nenn + Basis + Passung, Basis = Zugabe + Sitz der Welle. `bereich` prüft die
// gemessenen Wellenmaße (und setzt nach einem Fehler endliche Ersatzwerte), die Passung prüft der Aufrufer.
export function wellenLoch(a, bereich, warn, meldung) {
  const w = WELLEN[a.welle];
  let nenn = w.durchmesser, flaeche = w.flaeche, fase = w.fase, dLaenge = w.dLaenge;
  if (a.welle === "gemessen") {
    bereich("wellenDurchmesser", 2, 12.7); bereich("dFlaeche", a.wellenDurchmesser / 2, a.wellenDurchmesser);
    bereich("dLaenge", 1, 60); bereich("wellenFase", 0, 1);
    nenn = a.wellenDurchmesser; flaeche = a.dFlaeche; fase = a.wellenFase; dLaenge = a.dLaenge;
    if (flaeche === nenn) warn("welle", "Runde Welle hält nur über Klemmsitz – Halt kommt mit v1.1");
  }
  const basis = r9(a.zugabe + w.sitz);
  const basisQuelle = `Zugabe ${textZahl(a.zugabe)} + Sitz ${textZahl(w.sitz)}`;
  if (!Number.isFinite(basis) || basis < -1 || basis > 1) meldung("zugabe", "Zugabe + Sitz muss zwischen −1 und +1 liegen");
  const loch = nenn + basis + a.passung, s = flaeche + basis + a.passung;
  return { welle: w, nenn, flaeche, fase, dLaenge, basis, basisQuelle, loch, s, rWirk: Math.max(loch, nenn) / 2 };
}

// Der Plan eines Knopfs: alles, was ohne Kern geht – Prüfungen (fehler mit Feld), Klemmen mit Warnung, Kontur,
// Bohrprofil und Werkzeuge in Knopfkoordinaten (Z = Achse, z = 0 Unterseite, Zeiger nach +X), Lage, Serienorte
export function knopfPlan(eingabe) {
  const a = { ...knopfVorgaben(eingabe.vorlage), ...eingabe };
  const fehler = [], warnungen = [], info = [];
  const meldung = (feld, text) => fehler.push({ feld, text });
  const warn = (feld, text) => warnungen.push({ feld, text });
  const bereich = (feld, min, max, ganz = false) => {
    const x = a[feld];
    if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max || (ganz && !Number.isInteger(x))) {
      meldung(feld, `${feld}: ${min} … ${max}${ganz ? ", ganzzahlig" : ""}`);
      // Nach Fehler mit endlichen Ersatzwerten weiterplanen; gueltig bleibt false.
      a[feld] = min;
    }
  };
  bereich("durchmesser", 2, 80); bereich("hoehe", 5, 60);
  bereich("passung", -0.5, 0.5); bereich("welleFrei", 3, 40); bereich("abstand", 0, 5);
  bereich("rippen", 3, 1000, true); bereich("rillenTiefe", 0, 2); bereich("zugabe", -1, 1);
  bereich("anzahl", 1, 48, true); bereich("serienAbstand", 3, 20);
  bereich("zeigerwinkel", -180, 270); bereich("zeigerBreite", MIN_WAND, 5); bereich("kerbenTiefe", 0.2, 5);
  const wl = wellenLoch(a, bereich, warn, meldung);
  const { welle: w, nenn, flaeche, fase, dLaenge, basis, basisQuelle, loch, s } = wl;
  const r = loch / 2, rWirk = wl.rWirk, R = a.durchmesser / 2, b = LINIE;
  const lage = a.lage === "auto" ? (a.oben === "rund" ? "fuss" : "kopf") : a.lage;
  const H = a.hoehe;
  info.push({ text: `Loch Ø${textZahl(loch)}, Fläche ${textZahl(s)}`, quelle: `${basisQuelle}${a.passung ? `, Passung ${a.passung > 0 ? "+" : ""}${textZahl(a.passung)}` : ""}; ${w.quelle}` });

  // Reihenfolge: Tiefe → n_max → Mindestdurchmesser. Nie erst n begrenzen.
  const tMin = Math.max(0.3, 0.5 * b), tMax = Math.min(2, R - rWirk - MIN_WAND);
  if (a.griff === "rippen") {
    if (tMax < tMin - 1e-9) { a.griff = "glatt"; warn("griff", "Rippen gesperrt: t_max < t_min; Griff glatt"); }
    else {
      const t = Math.max(tMin, Math.min(a.rillenTiefe, tMax));
      if (Math.abs(t - a.rillenTiefe) > 1e-9) warn("rillenTiefe", `Rillentiefe ${textZahl(a.rillenTiefe)} → ${textZahl(t)} (Wand)`);
      a.rillenTiefe = t;
    }
  }
  const nMax = rippenMaximum(a.durchmesser, a.rillenTiefe, b);
  if (a.griff === "rippen") {
    if (nMax < 3) { a.griff = "glatt"; warn("griff", "Keine druckbare Rippenzahl; Griff glatt"); }
    else if (a.rippen > nMax) { warn("rippen", `${a.rippen} Rippen nicht druckbar → ${nMax}`); a.rippen = nMax; }
  }
  // Bei gesperrter Rippenwahl bleibt auch der ursprüngliche Mindest-Ø sichtbar/prüfbar.
  const dMin = 2 * (rWirk + MIN_WAND + (eingabe.griff === "glatt" ? 0 : tMin));
  if (a.durchmesser < dMin - 1e-9) meldung("durchmesser", `Ø${textZahl(a.durchmesser)} zu klein (min ${textZahl(dMin)})`);
  const rillen = a.griff === "rippen" ? rillenMasse(a.durchmesser, a.rillenTiefe, a.rippen) : null;

  let Rs = R, hs = 0;
  if (a.schuerze === "fase") {
    bereich("schuerzeDurchmesser", a.durchmesser + 1, a.durchmesser + 30); bereich("schuerzeHoehe", 0.5, 10);
    Rs = a.schuerzeDurchmesser / 2; hs = a.schuerzeHoehe;
  }
  let rt = 0, tt = 0;
  if (a.tasche !== "keine") {
    if (a.tasche === "frei") { bereich("taschenDurchmesser", 0.1, 80); bereich("taschenTiefe", 0.1, 60); }
    const t = a.tasche === "frei" ? { durchmesser: a.taschenDurchmesser, tiefe: a.taschenTiefe } : KNOPF_TASCHEN[a.tasche];
    rt = t.durchmesser / 2; tt = t.tiefe;
    if (rt - r < 0.3 - 1e-9) meldung("tasche", "Taschenradius muss mindestens 0,3 über Lochradius liegen");
    if (Math.abs(Rs - rt) < 0.3 - 1e-9) meldung("tasche", "Koaxiale Tasche/Schürze: Radienabstand kleiner als 0,3");
  }
  const T = a.welleFrei - a.abstand + tt;
  if (T < 3) meldung("abstand", "Bohrtiefe kleiner als 3");
  const re = nenn / 2 - fase;
  const Tc = lage === "fuss" ? T - (r - re) : T;
  const spitze = lage === "fuss" ? Tc + r : T;
  const deckel = H - spitze, deckelMin = DECKEL_MIN;
  if (deckel < deckelMin - 1e-9) meldung("hoehe", `Deckel ${textZahl(deckel)} kleiner als ${textZahl(deckelMin)}`);
  const abstand = a.welleFrei + tt - T;
  const endeEinfuehrung = rt ? tt + rt - r : 0.5;
  if (Tc <= endeEinfuehrung) meldung("tasche", "Taschendecke/Einführfase reicht bis über den Dachansatz");

  const d = a.zeiger === "oben" ? a.kerbenTiefe : 0;
  if (a.oben !== "flach") {
    bereich("obenMass", 0.3, a.oben === "rund" ? R / 2 : 3);
    if (a.zeiger === "oben") {
      const m = nahtMass(a.obenMass, H, [H - d]);
      if (Math.abs(m - a.obenMass) > 1e-9) { warn("obenMass", `${a.oben === "rund" ? "Rundung" : "Fase"} ${textZahl(a.obenMass)} → ${textZahl(m)} (Abstand zur Zeigerkerbe)`); a.obenMass = m; }
      if (a.obenMass > (a.oben === "rund" ? R / 2 : 3)) meldung("obenMass", "Nahtkorrektur überschreitet zulässiges Maß");
    }
  }
  const obenMass = a.oben === "flach" ? 0 : a.obenMass;
  const za = hs + Rs - R;
  if (za >= H - obenMass) meldung("schuerzeHoehe", "Schürzenfase und Oberkante überlappen");
  const aussen = linien([[Rs, 0], ...(hs ? [[Rs, hs], [R, za]] : []), [R, H - obenMass]]);
  if (a.oben === "rund") {
    const k = obenMass / Math.sqrt(2);
    aussen.segmente.push({ art: "bogen", ueber: [R - obenMass + k, H - obenMass + k], nach: [R - obenMass, H] });
  } else if (a.oben === "fase") aussen.segmente.push({ art: "linie", nach: [R - obenMass, H] });
  aussen.segmente.push({ art: "linie", nach: [0, H] });
  const kontur = { start: [0, 0], segmente: [{ art: "linie", nach: aussen.start }, ...aussen.segmente, { art: "linie", nach: [0, 0] }] };
  // Nur die offene Eintrittsseite erweitern: Radien der Passflächen bleiben r bzw. rt.
  const u = OFFEN_UEBERSTAND;
  const bohrRand = rt ? [[rt, -u], [rt, tt], [r, endeEinfuehrung]] : [[r + 0.5 + u, -u], [r, 0.5]];
  bohrRand.push([r, Tc]);
  if (lage === "fuss") bohrRand.push([0, spitze]);
  else bohrRand.push([0, T]);
  const bohrprofil = linien([[0, -u], ...bohrRand, [0, -u]]);
  const bohrSeite = linien([...(rt ? [[rt, 0], [rt, tt], [r, endeEinfuehrung]] : [[r + 0.5, 0], [r, 0.5]]), [r, Tc], [0, spitze]]);
  const taschenwand = rt ? rzWand(aussen, [linien([[rt, 0], [rt, tt], [r, endeEinfuehrung]])]) : Infinity;
  // Innenprofil gegen Außenprofil, zusätzlich Rippenboden gegen wirksamen Wellendurchmesser.
  const wand = Math.min(rzWand(aussen, [bohrSeite]), R - (rillen ? a.rillenTiefe : 0) - rWirk);
  if (taschenwand < MIN_WAND - 1e-9) meldung("tasche", `Taschenwand ${textZahl(taschenwand)} kleiner als ${textZahl(MIN_WAND)} (r,z)`);
  else if (wand < MIN_WAND - 1e-9) meldung("durchmesser", `Wand ${textZahl(wand)} kleiner als ${textZahl(MIN_WAND)} (r,z)`);
  // Die Kerbe beginnt bei 0,3R, nicht auf der Achse über der Dachspitze.
  if (a.zeiger === "oben" && rzWand(linien([[0.3 * R, H - d], [R, H - d]]), [bohrSeite]) < MIN_WAND - 1e-9) meldung("hoehe", "Zu wenig Wand zwischen Zeigerkerbe und Bohrung");

  // Schlüssel: Unterkante an der Wand z_k = T − D-Länge + 0,2, 45° nach innen. Die 45°-Schräge darf nicht auf der
  // 45°-Einführfase bzw. der Taschendecke liegen (sonst Berührlinie): mit Tasche beginnt der Schlüssel
  // ≥ 0,3 über der Decke, ohne Tasche wird ein Ansatz unter 0,5 + 0,3 zu „ganz D“ (Abflachung schneidet die Fase).
  const h = s - r;
  let zk = T - dLaenge + 0.2, ganzD = !rt && (dLaenge >= T || zk < 0.5 + NAHT_ABSTAND);
  if (rt && zk < endeEinfuehrung + NAHT_ABSTAND) {
    if (flaeche < nenn) warn("dLaenge", `Abflachung beginnt ${textZahl(endeEinfuehrung + NAHT_ABSTAND - zk)} höher (über der Taschendecke)`);
    zk = endeEinfuehrung + NAHT_ABSTAND;
  }
  if (flaeche < nenn && !ganzD && zk + r - h > Tc - NAHT_ABSTAND) meldung("tasche", "Kein Platz für die Abflachung über der Taschendecke – Tasche flacher oder Welle länger");
  if (ganzD) zk = -u;
  // Ganz D: Prisma reicht über die Einführfase hinaus (r + 0,5 + ü + 0,3), damit kein Fasenrest stehen bleibt
  const xs = ganzD ? r + 0.5 + u + NAHT_ABSTAND : r + 0.5;
  const schluessel = flaeche < nenn ? {
    profil: linien(ganzD
      ? [[h, -u], [xs, -u], [xs, spitze + u], [h, spitze + u], [h, -u]]
      : [[h, zk + r - h], [xs, zk + r - xs], [xs, spitze + u], [h, spitze + u], [h, zk + r - h]]),
    halbBreite: xs, winkel: -a.zeigerwinkel,
  } : null;
  const werkzeuge = [{ art: "bohrung", profil: bohrprofil, schluessel }];
  const phase = rillen ? 180 / a.rippen : 0;
  if (rillen) {
    const rr = rillen.radius;
    // Naht im Radialbereich des Rillenendes vermeiden, den 45°-Auslauf als Ganzes verschieben.
    let auslauf = hs ? hs + (Rs - R) / 2 : -u - rr;
    if (hs && Rs - R < 0.6) auslauf = hs + 0.3;
    const rillenProfil = hs
      ? linien([[0, auslauf - rr], [rr, auslauf], [rr, H + u], [0, H + u], [0, auslauf - rr]])
      : linien([[0, -u], [rr, -u], [rr, H + u], [0, H + u], [0, -u]]);
    for (let i = 0; i < a.rippen; i++) werkzeuge.push({ art: "rille", profil: rillenProfil, mitte: rillen.mitte, winkel: phase + i * 360 / a.rippen });
  }
  if (a.zeiger === "oben") {
    // Die Kerbe liegt mittig auf einem Steg. Kommen ihre Seiten den Nachbarrillen näher als 0,3 (Steg ≈ Breite: dünne
    // Restwand, fast tangentiale Werkzeugflächen), endet sie 0,3 vor dem Rillengrund (R − t).
    let xEnde = R + u;
    if (rillen && rillen.mitte * Math.sin(Math.PI / a.rippen) - rillen.radius - a.zeigerBreite / 2 < NAHT_ABSTAND - 1e-9) {
      xEnde = R - a.rillenTiefe - NAHT_ABSTAND;
      info.push({ text: `Kerbe endet bei r ${textZahl(xEnde)} vor den Rillen (Steg ${textZahl(rillen.steg)} für Breite ${textZahl(a.zeigerBreite)} + 2 × 0,3 zu schmal)`, quelle: "Tangential-Regel" });
      if (xEnde - 0.3 * R < 2 * b) meldung("zeigerBreite", "Kerbe oben hat neben den Rillen keinen Platz – Zeiger schmaler, weniger Rippen oder keiner");
    }
    werkzeuge.push({ art: "zeiger", min: [0.3 * R, -a.zeigerBreite / 2, H - d], max: [xEnde, a.zeigerBreite / 2, H + u] });
  }
  if (a.zeiger === "schuerze") {
    if (!hs) meldung("zeiger", "Schürzenlinie braucht eine Schürze");
    else werkzeuge.push({ art: "zeiger", min: [R + 0.3, -a.zeigerBreite / 2, -u], max: [Rs + u, a.zeigerBreite / 2, za + u] });
  }
  warnungen.push(...ueberhaenge(a.oben, lage));
  const serienOrte = [], pitch = 2 * Rs + a.serienAbstand;
  const spalten = Math.max(1, Math.ceil(Math.sqrt(a.anzahl * SERIE_BREITE) - 1e-9));
  for (let i = 0; i < a.anzahl; i++) serienOrte.push([Rs + (i % spalten) * pitch, Rs + Math.floor(i / spalten) * pitch]);
  info.push({ text: `T ${textZahl(T)}, Ansatz ${textZahl(Tc)}, Spitze ${textZahl(spitze)}, Deckel ${textZahl(deckel)}, Abstand ${textZahl(abstand)}`, quelle: "Anschlagrechnung, 45°-Dach" });
  if (rillen) info.push({ text: `Nut ${textZahl(rillen.nut)} ≥ ${textZahl(1.5 * b)}, Steg ${textZahl(rillen.steg)} ≥ ${textZahl(2 * b)}`, quelle: "feste Linienregeln (Linie 0,45)" });
  const huellvolumen = pappusVolumen(kontur);
  info.push({ text: `Hülle ${textZahl(Math.round(huellvolumen / 100) / 10)} cm³ (ohne Abzüge)`, quelle: "Pappus; fertiges Boolean-Volumen erst beim Bauen" });
  return { gueltig: fehler.length === 0, parameter: a, fehler, warnungen, info, basis, basisQuelle, lochDurchmesser: loch, lochFlaeche: s,
    hoehe: H, lage, M_lage: lageMatrix(lage, H), bohrtiefe: T, dachansatz: Tc, spitze, deckel, deckelMin, abstand,
    dMin, tMin, tMax, nMax, rillen, rillenPhase: phase, kerbenTiefe: d, taschenwand, wand, kontur, bohrprofil, werkzeuge, serienOrte, huellvolumen };
}

// ── Reine Regeln. Maße in mm, in Knopfkoordinaten. ─────────────────────────────────────────────────────────────

export const lageMatrix = (lage, h) => lage === "fuss"
  ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  : [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, h, 1];

export function ueberstand(radial, kappen, naehte) {
  const m = [];
  if (!Number.isFinite(radial) || radial < NAHT_ABSTAND - 1e-9) m.push({ feld: "werkzeug", text: "Radialer Überstand kleiner als 0,3" });
  for (const k of kappen) for (const [r, z] of naehte) {
    if (r >= k.radius[0] && r <= k.radius[1] && Math.abs(z - k.z) < NAHT_ABSTAND - 1e-9) m.push({ feld: "naht", text: "Werkzeugkappe weniger als 0,3 von Konturnaht" });
  }
  return m;
}
export function nahtMass(mass, hoehe, kappen) {
  // Naht z = H − Maß nach unten verschieben; Werkzeugkappen bleiben auf ihrem Raster.
  let z = hoehe - mass;
  for (;;) {
    const k = kappen.find((k) => Math.abs(z - k) < NAHT_ABSTAND - 1e-9);
    if (k === undefined) return hoehe - z;
    z = k - NAHT_ABSTAND;
  }
}

const minus2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const kreuz2 = (a, b) => a[0] * b[1] - a[1] * b[0];
function punktStrecke(p, a, b) {
  const v = minus2(b, a), d = v[0] ** 2 + v[1] ** 2;
  const t = d ? Math.max(0, Math.min(1, ((p[0] - a[0]) * v[0] + (p[1] - a[1]) * v[1]) / d)) : 0;
  return Math.hypot(p[0] - a[0] - t * v[0], p[1] - a[1] - t * v[1]);
}
export function streckenAbstand(a, b, c, d) {
  const v = minus2(b, a), w = minus2(d, c), q = minus2(c, a), den = kreuz2(v, w);
  if (Math.abs(den) > 1e-12) {
    const t = kreuz2(q, w) / den, u = kreuz2(q, v) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(punktStrecke(a, c, d), punktStrecke(b, c, d), punktStrecke(c, a, b), punktStrecke(d, a, b));
}
// Offene Konturstücke: keine künstliche Schließkante! Eintritt und Achse werden vom Aufrufer ausgelassen.
// Bögen werden mit garantierter Sehnenabweichung ≤ 1e-4 angenähert, die Abstandsschranke ist konservativ.
const SEHNEN_FEHLER = 1e-4;
function strecken(p) {
  const kanten = [];
  let a = p.start;
  for (const s of p.segmente) {
    const g = s.art === "bogen" ? bogenDurch(a, s.ueber, s.nach) : null;
    if (!g) kanten.push([a, s.nach, 0]);
    else {
      const winkel = g.bis - g.von;
      const n = Math.max(1, Math.ceil(Math.abs(winkel) / (2 * Math.acos(Math.max(-1, 1 - SEHNEN_FEHLER / g.radius)))));
      let von = a;
      for (let i = 1; i <= n; i++) {
        const w = g.von + winkel * i / n;
        const nach = i === n ? s.nach : [g.mitte[0] + g.radius * Math.cos(w), g.mitte[1] + g.radius * Math.sin(w)];
        kanten.push([von, nach, SEHNEN_FEHLER]); von = nach;
      }
    }
    a = s.nach;
  }
  return kanten;
}
export function rzWand(kontur, werkzeugprofile) {
  const a = strecken(kontur);
  let wand = Infinity;
  for (const p of werkzeugprofile) {
    const b = strecken(p);
    for (const [u, v, ea] of a) for (const [x, y, eb] of b) wand = Math.min(wand, streckenAbstand(u, v, x, y) - ea - eb);
  }
  return Math.max(0, wand);
}
export function ueberhaenge(oben, lage) {
  // Alle übrigen Enden (Tasche, Dach, Rillen, Schlüssel, Schürze) sind konstruktiv 45°.
  return oben === "rund" && lage === "kopf" ? [{ feld: "lage", text: "Rundung am Boden – Überhang, Fuß unten wählen" }] : [];
}

// ── Parameter (Version 2), Normalisieren, Plan-Anbindung ──────────────────────────────────────────────────────

export const DREHKNOPF_ART = "drehknopf";
export const DREHKNOPF_VERSION = 2;
export const VORLAGEN = Object.freeze(["s", "m", "l", "pedal", "frei"]);
export const VORLAGE_NAMEN = Object.freeze({ s: "Eurorack S", m: "Eurorack M", l: "Eurorack L", pedal: "Pedal", frei: "frei" });
export const WELLEN_IDS = Object.freeze(["d6", "t18", "t24", "gemessen"]);

// Wechsel von Vorlage bzw. Welle: deren Werte einsetzen (nur beim Wechsel – vorlageAngewandt/welleAngewandt); die
// Schürze folgt dem Ø, wenn sie sonst kleiner als Ø + 1 würde (behält ihren Überstand). Liefert ALLE Werte (neues Objekt).
export function wechselAnwenden(roh) {
  const p = { ...roh };
  if (typeof p.vorlage === "string" && p.vorlage !== p.vorlageAngewandt) {
    if (Object.hasOwn(KNOPF_VORLAGEN, p.vorlage)) {
      const v = KNOPF_VORLAGEN[p.vorlage];
      Object.assign(p, {
        durchmesser: v.durchmesser, durchmesserAngewandt: v.durchmesser, hoehe: v.hoehe, rippen: v.rippen, welle: v.welle,
        schuerze: v.schuerzeDurchmesser ? "fase" : "keine", schuerzeDurchmesser: v.schuerzeDurchmesser, schuerzeHoehe: v.schuerzeHoehe,
        ...(!v.schuerzeDurchmesser && p.zeiger === "schuerze" && { zeiger: "oben" }),
      });
    }
    p.vorlageAngewandt = p.vorlage;
  }
  // Schürze folgt dem Ø, wenn sie sonst zu klein würde (Ø_s ≥ Ø + 1): bisheriger Überstand, mindestens 1
  if (typeof p.durchmesser === "number" && typeof p.durchmesserAngewandt === "number" && p.durchmesser !== p.durchmesserAngewandt) {
    if (p.schuerze === "fase" && typeof p.schuerzeDurchmesser === "number" && p.schuerzeDurchmesser < p.durchmesser + 1) {
      p.schuerzeDurchmesser = p.durchmesser + Math.max(1, p.schuerzeDurchmesser - p.durchmesserAngewandt);
    }
    p.durchmesserAngewandt = p.durchmesser;
  }
  if (typeof p.welle === "string" && p.welle !== p.welleAngewandt && Object.hasOwn(WELLEN, p.welle)) {
    const w = WELLEN[p.welle];
    // „gemessen“ übernimmt die Maße der bisherigen Welle als Startwerte zum Überschreiben
    if (p.welle !== "gemessen") Object.assign(p, { wellenDurchmesser: w.durchmesser, dFlaeche: w.flaeche, dLaenge: w.dLaenge, wellenFase: w.fase });
    Object.assign(p, { welleFrei: w.frei, zeigerwinkel: w.zeigerwinkel, welleAngewandt: p.welle });
  }
  return p;
}
// normalisieren(p) des Erzeugers: nur die geänderten Werte – nichts geändert, nichts zurück (idempotent)
export function drehknopfNormalisieren(p) {
  const q = wechselAnwenden(p);
  const geaendert = {};
  for (const k of Object.keys(q)) if (q[k] !== p[k]) geaendert[k] = q[k];
  return Object.keys(geaendert).length ? geaendert : undefined;
}

export function drehknopfVorgaben() {
  const v = knopfVorgaben("m");
  return { ...v, vorlageAngewandt: "m", durchmesserAngewandt: v.durchmesser, welleAngewandt: v.welle, uebernommen: "" };
}

// Parameter des Erzeugers → Planer-Eingabe (Vorlage „frei“ plant mit den Werten selbst)
export function knopfEingabe(p) {
  const { vorlageAngewandt: _v, durchmesserAngewandt: _d, welleAngewandt: _w, uebernommen: _u, ...rest } = p;
  return { ...rest, vorlage: p.vorlage === "frei" ? "m" : p.vorlage };
}

// „aus 0.8 übernommen“ (Migration im Kern, daten/migration.ts uebernommenJson): JSON {Parameter: Wert}; genannt wird,
// was noch denselben Wert hat
export function uebernommenListe(text, p) {
  if (typeof text !== "string" || !text) return [];
  try {
    const w = JSON.parse(text);
    if (typeof w !== "object" || w === null || Array.isArray(w)) return [];
    return Object.entries(w).filter((e) => typeof e[1] === "number" && p[e[0]] === e[1]);
  } catch {
    return [];
  }
}

const LAGE_TEXT = Object.freeze({ fuss: "Fuß unten", kopf: "Kopf unten" });
const mm = textZahl;
const UEBERNOMMEN_NAMEN = Object.freeze({ hoehe: "Höhe", kerbenTiefe: "Kerbentiefe", abstand: "Abstand zur Buchse", zugabe: "Zugabe" });
export function knopfInfo(q, p) {
  const z = q.info.map((i) => ({ wert: `${i.text} (${i.quelle})` }));
  z.unshift({ name: "Drucklage", wert: `${LAGE_TEXT[q.lage]}${q.parameter.lage === "auto" ? " (auto)" : ""}` });
  z.unshift({ name: "Passung", wert: `Loch Ø${mm(q.lochDurchmesser)} = Welle ${mm(q.lochDurchmesser - q.basis - q.parameter.passung)} + ${q.basisQuelle}${q.parameter.passung ? ` ${q.parameter.passung > 0 ? "+" : "−"} ${mm(Math.abs(q.parameter.passung))}` : ""}` });
  const alt = p ? uebernommenListe(p.uebernommen, p) : [];
  if (alt.length) z.push({ name: "aus 0.8 übernommen", wert: alt.map(([k, v]) => `${UEBERNOMMEN_NAMEN[k] ?? k} ${mm(v)}`).join(" · ") });
  if (q.parameter.anzahl > 1) z.push({ name: "Serie", wert: `${q.parameter.anzahl} Knöpfe, Raster ${mm(2 * (q.parameter.schuerze === "fase" ? q.parameter.schuerzeDurchmesser / 2 : q.parameter.durchmesser / 2) + q.parameter.serienAbstand)} mm` });
  for (const w of q.warnungen) z.push({ name: "Hinweis", wert: w.text });
  return z;
}

// Plan zu den (angeglichenen) Werten: { ok, plan, info, hinweise } oder { ok: false, fehler, feld }
export function drehknopfPlanen(p) {
  const q = knopfPlan(knopfEingabe(p));
  if (!q.gueltig) return { ok: false, fehler: q.fehler.map((f) => f.text).join(" · "), feld: q.fehler[0]?.feld };
  return { ok: true, plan: q, info: knopfInfo(q, p), hinweise: q.warnungen.map((w) => w.text) };
}

// ── Dialog (eine Hauptfrage in Schleife, Abschnitte Form · Welle · Griff · Zeiger · Serie) ──────────────────────

export const DREHKNOPF_HINWEIS = "Drehknopf: Ø und Höhe tippen, Optionen wählen – Enter fertig";
const FORM = "Form", WELLE = "Welle", GRIFF = "Griff", ZEIGER = "Zeiger", SERIE = "Serie", DRUCK = "Lage";
// Panel-Abschnitte wie die eingebauten Spiel- und Zugabe-Felder (befehle/zugaben.ts ABSCHNITT_PASSUNG/ABSCHNITT_ZUGABEN)
const PASSUNG = "Passung", ZUGABEN = "Zugaben";
const ZUGABE_GRENZEN = Object.freeze([-1, 2]); // wie befehle/zugaben.ts – den Bereich der Basis (±1) prüft der Plan

const vorlageHinweis = (v) => {
  const k = KNOPF_VORLAGEN[v];
  return `Ø${mm(k.durchmesser)} × ${mm(k.hoehe)}${k.schuerzeDurchmesser ? `, Schürze Ø${mm(k.schuerzeDurchmesser)}` : ""}, ${k.rippen} Rippen, ${WELLEN[k.welle].name}`;
};
export const VORLAGE_WERTE = Object.freeze(VORLAGEN.map((v) => Object.freeze({ wert: v, name: VORLAGE_NAMEN[v], hinweis: v === "frei" ? "Werte bleiben, wie getippt" : vorlageHinweis(v) })));
export const PASSUNG_AUSWAHL = Object.freeze([
  Object.freeze({ wert: -PASSUNG_STUFE, name: "fester", hinweis: `−${mm(PASSUNG_STUFE)} mm auf den Ø` }),
  Object.freeze({ wert: 0, name: "Sitz", hinweis: "Basis = Zugabe + Sitz der Welle" }),
  Object.freeze({ wert: PASSUNG_STUFE, name: "lockerer", hinweis: `+${mm(PASSUNG_STUFE)} mm auf den Ø` }),
]);

/**
 * fragen(p): der Dialog zu diesen Werten als Überlagerung der festen Parameter – Grenzen der Felder (einige folgen den
 * Werten: Rundung ≤ Ø/4, Schürze Ø + 1 … Ø + 30, D-Fläche ≤ Wellen-Ø, Rippen ≤ n_max, Rillentiefe t_min … t_max),
 * Felder, die nicht gelten, und gesperrte Optionen mit Grund (Vorlagen, die mit den übrigen Werten nicht gehen).
 * `q`: der Plan zu genau diesen Werten, falls schon gerechnet.
 */
export function drehknopfFragen(p, q = drehknopfPlanen(p)) {
  const plan = q.ok ? q.plan : null;
  const verstecken = [];
  const felder = {
    durchmesser: { min: 2, max: 80 },
    hoehe: { min: 5, max: 60 },
    passung: { min: -0.5, max: 0.5 },
    zugabe: { min: ZUGABE_GRENZEN[0], max: ZUGABE_GRENZEN[1] },
    welleFrei: { min: 3, max: 40 },
    abstand: { min: 0, max: 5 },
    anzahl: { min: 1, max: 48 },
    serienAbstand: { min: 3, max: 20 },
  };
  // Grenzen, die den Werten folgen: bei unsinnigen Werten (der Plan lehnt sie ab) nie min über max
  const bis = (min, max) => ({ min, max: Math.max(min, max) });
  if (p.oben === "flach") verstecken.push("obenMass");
  else felder.obenMass = { name: p.oben === "rund" ? "Rundung oben" : "Fase oben", ...bis(0.3, p.oben === "rund" ? p.durchmesser / 4 : 3) };
  if (p.schuerze === "fase") Object.assign(felder, { schuerzeDurchmesser: { min: p.durchmesser + 1, max: p.durchmesser + 30 }, schuerzeHoehe: { min: 0.5, max: 10 } });
  else verstecken.push("schuerzeDurchmesser", "schuerzeHoehe");
  if (p.tasche === "frei") Object.assign(felder, { taschenDurchmesser: { min: 0.1, max: 80 }, taschenTiefe: { min: 0.1, max: 60 } });
  else verstecken.push("taschenDurchmesser", "taschenTiefe");
  if (p.welle === "gemessen") Object.assign(felder, { wellenDurchmesser: { min: 2, max: 12.7 }, dFlaeche: bis(p.wellenDurchmesser / 2, p.wellenDurchmesser), dLaenge: { min: 1, max: 60 }, wellenFase: { min: 0, max: 1 } });
  else verstecken.push("wellenDurchmesser", "dFlaeche", "dLaenge", "wellenFase");
  if (p.griff === "rippen") Object.assign(felder, { rippen: { min: 3, max: plan?.nMax || 1000 }, rillenTiefe: { min: plan?.tMin ?? 0, max: Math.max(plan?.tMin ?? 0, plan?.tMax ?? 2) } });
  else verstecken.push("rippen", "rillenTiefe");
  if (p.zeiger !== "keiner") Object.assign(felder, { zeigerwinkel: { min: -180, max: 270 }, zeigerBreite: { min: MIN_WAND, max: 5 } });
  else verstecken.push("zeigerwinkel", "zeigerBreite");
  if (p.zeiger === "oben") felder.kerbenTiefe = { min: 0.2, max: 5 };
  else verstecken.push("kerbenTiefe");

  const optionen = {};
  // Gesperrte Vorlagen nennen ihren Grund („Ø10 zu klein (min 10,65)“): mit der Vorlage angeglichen geplant
  const vorlage = {};
  for (const v of VORLAGEN) {
    if (v === "frei") continue;
    const r = drehknopfPlanen(wechselAnwenden({ ...p, vorlage: v }));
    if (!r.ok) vorlage[v] = { gesperrt: true, hinweis: r.fehler };
  }
  if (Object.keys(vorlage).length) optionen.vorlage = vorlage;
  if (plan && plan.tMax < plan.tMin - 1e-9) optionen.griff = { rippen: { gesperrt: true, hinweis: "t_max < t_min – Ø zu klein für Rillen" } };
  if (p.schuerze !== "fase") optionen.zeiger = { schuerze: { gesperrt: true, hinweis: "nur mit Schürze" } };
  if (p.oben === "rund") optionen.lage = { kopf: { hinweis: "Rundung am Boden – Überhang" } };
  return { verstecken, felder, optionen };
}

// ── Bauen über den Kern der Zelle ──────────────────────────────────────────────────────────────────────────────
// Knopfkoordinaten: Z = Knopfachse, z = 0 Unterseite (Welleneintritt), Zeiger nach +X. Was ein Bau nebenbei anlegt
// (Kurven, Bereiche, Zwischenkörper), räumt Formwerk nach dem Ruf ab.

const Z = Object.freeze([0, 0, 1]);
const runden = (m) => m.map((x) => (Math.abs(x) < 1e-15 ? 0 : x));
const DREH_URSPRUNG = Object.freeze([0, 0, 0]);
// Ebene der (r, z)-Kontur: enthält die Achse Z und die r-Richtung X; (r, z) ↦ ursprung + r·x + z·achse
const DREH_EBENE = Object.freeze({ ursprung: DREH_URSPRUNG, normale: Object.freeze([0, -1, 0]), xRichtung: Object.freeze([1, 0, 0]) });
const imSystem = (q) => plus(DREH_URSPRUNG, plus(mal([1, 0, 0], q[0]), mal(Z, q[1])));

// Drehprofil → Kurven (Strecken, Bögen durch drei Punkte) → genau ein Bereich → um Z gedreht (wie der Werkzeugbau des
// Kerns, werkzeuge/drehprofil.ts drehprofilBauen – dieselben Anfragen, also dieselbe Geometrie)
export async function drehprofilBauen(kern, profil) {
  const grund = drehprofilPruefen(profil);
  if (grund) throw new Error(grund);
  const q = drehprofilNormalisieren(profil);
  const kurven = [];
  let a = q.start;
  for (const s of q.segmente) {
    kurven.push(await kern.kurve(s.art === "linie" ? { art: "linie", a: imSystem(a), b: imSystem(s.nach) } : { art: "bogen3", a: imSystem(a), m: imSystem(s.ueber), b: imSystem(s.nach) }));
    a = s.nach;
  }
  const bereiche = await kern.regionen(DREH_EBENE, kurven);
  if (bereiche.length !== 1) throw new Error(`Drehprofil ergab ${bereiche.length} Bereiche statt einem (überschneidet es sich?)`);
  return kern.drehen(bereiche[0], { punkt: [0, 0, 0], richtung: [0, 0, 1] });
}
// Ein Drehkörper aus dem Teil-Cache (gleiches Profil, gleicher Körper – auch über Vorschauen hinweg)
const drehkoerper = (kern, profil) => kern.cache.teil(`drehprofil|${JSON.stringify(profil)}`, () => drehprofilBauen(kern, profil));

// Prisma aus einem (x, z)-Profil: Ebene y = −halb, längs +y über 2·halb, dann um Z auf `winkel` Grad gedreht
function prismaPunkte(p, halb, winkel) {
  const m = drehung(Z, winkel);
  const an = (x, y, z) => [m[0] * x + m[4] * y, m[1] * x + m[5] * y, z];
  const punkte = [p.start, ...p.segmente.map((s) => s.nach)];
  if (Math.hypot(punkte[0][0] - punkte.at(-1)[0], punkte[0][1] - punkte.at(-1)[1]) < 1e-9) punkte.pop();
  return { punkte: punkte.map(([x, z]) => an(x, -halb, z)), richtung: an(0, 1, 0) };
}
async function prismaBauen(kern, punkte, richtung, hoehe) {
  const kurve = await kern.kurve({ art: "polylinie", punkte, geschlossen: true });
  return kern.hochziehen(kurve, hoehe, { richtung });
}

// Bohrwerkzeug: Drehkörper des Bohrprofils, mit D-Fläche minus Schlüsselprisma – EIN Körper im Cache
export async function bohrwerkzeugBauen(kern, w) {
  const dreh = await drehkoerper(kern, w.profil);
  const s = w.schluessel;
  if (!s) return dreh;
  return kern.cache.teil(`knopf-bohrung|${JSON.stringify(w)}`, async () => {
    const p = prismaPunkte(s.profil, s.halbBreite, s.winkel);
    const prisma = await kern.cache.teil(`knopf-schluessel|${JSON.stringify(p)}`, () => prismaBauen(kern, p.punkte, p.richtung, 2 * s.halbBreite));
    return kern.abziehen(dreh, [prisma]);
  });
}

// Rillenwerkzeuge: ein Drehkörper auf der Achse, je Rille eine Kopie an (c, 0) um `winkel` gedreht – nacheinander
// (der Vermittler nimmt nur begrenzt viele Anfragen gleichzeitig), jede Kopie im Cache. Der Schlüssel nennt den Inhalt
// (Profil und Lage), nicht die Nummer des Körpers: Nummern gelten für Plugins nur während eines Baus.
async function rillenBauen(kern, rillen, signal) {
  if (!rillen.length) return [];
  const basis = await drehkoerper(kern, rillen[0].profil);
  const profil = JSON.stringify(rillen[0].profil);
  const aus = [];
  for (const r of rillen) {
    signal?.throwIfAborted();
    const m = runden(matMal(drehung(Z, r.winkel), verschiebung([r.mitte, 0, 0])));
    aus.push(istEins(m) ? basis : await kern.cache.teil(`rille|${profil}|${m.join(",")}`, () => kern.einbacken(basis, m)));
  }
  return aus;
}

const quader = (kern, min, max) => kern.cache.werkzeug({ art: "quader", ecke: min, groesse: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] });

// Der Knopf in Drucklage (z_min = 0, Achse durch den Ursprung). Wirft bei ungültigem Plan (der Rahmen baut den nie).
export async function knopfBauen(kern, plan, o = {}) {
  if (!plan.gueltig) throw new Error(`Drehknopf: ${plan.fehler.map((f) => f.text).join(" · ")}`);
  o.signal?.throwIfAborted();
  const huelle = await drehkoerper(kern, plan.kontur);
  const werkzeuge = [];
  for (const w of plan.werkzeuge) if (w.art === "bohrung") werkzeuge.push(await bohrwerkzeugBauen(kern, w));
  werkzeuge.push(...(await rillenBauen(kern, plan.werkzeuge.filter((w) => w.art === "rille"), o.signal)));
  for (const w of plan.werkzeuge) if (w.art === "zeiger") werkzeuge.push(await quader(kern, w.min, w.max));
  const k = await kern.abziehen(huelle, [...new Set(werkzeuge)]);
  // Lage einbacken (Kopf unten: (x, −y, H − z)); Fuß unten bleibt der Körper selbst
  return plan.M_lage.every((x, i) => x === EINS[i]) ? k : kern.einbacken(k, plan.M_lage);
}

// Serienorte mittig um den Ursprung: Ort i → Verschiebung
export function serienAnordnung(orte) {
  const xs = orte.map((o) => o[0]), ys = orte.map((o) => o[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return orte.map(([x, y]) => [x - cx, y - cy, 0]);
}

export const DRUCK_OBEN = Object.freeze([0, 0, 1]); // gebaut in Drucklage (Lage eingebacken)
// Serie: N Teile „knopf-1“ … mit EINEM gemeinsamen Körper (Bearbeiten ändert alle); Volumen statt Gewicht
export async function drehknopfBauen(kern, plan, o = {}) {
  const handle = await knopfBauen(kern, plan, o);
  const teile = serienAnordnung(plan.serienOrte).map((d, i) => ({ rolle: `knopf-${i + 1}`, name: "Drehknopf", handle, anordnung: verschiebung(d), druckOben: [...DRUCK_OBEN], druckbar: true }));
  const i = await kern.info(handle);
  const info = [{ name: "Volumen", wert: `${mm(Math.round(i.volumen / 100) / 10)} cm³ je Knopf (${mm(i.volumen)} mm³)` }];
  return { teile, info, hinweise: plan.parameter.anzahl > 1 ? [`Drehknopf-Serie (${plan.parameter.anzahl}): ein gemeinsamer Körper, Bearbeiten ändert alle`] : [] };
}

// ── Katalog und Skript-Hilfe (≥ 2 Beispiele, jedes ein Test in scripts/drehknopf-test.ts) ──────────────────────

export const DREHKNOPF_KATALOG = Object.freeze({
  symbol: "◉",
  kategorie: "vorlagen",
  suchbegriffe: Object.freeze(["drehknopf", "knopf", "knob", "poti", "potentiometer", "encoder", "regler", "rändel", "eurorack knopf", "pedal knopf"]),
  beschreibung: "Knöpfe für Potis und Encoder (D 6, Rändel 18/24, gemessen): Rippen, Zeiger, Mutter-Tasche – in Drucklage, auch als Serie",
});

// Unabhängiges Orakel (Startwerte): glatter Knopf Ø15, oben flach → Kopf unten, H 16 (kein Raster), D 6 mit Zugabe 0,2:
// Loch 6,2 / Fläche 4,7, T = 10 − 1 = 9, Einführfase 0,5, Schlüssel ab z_k = 9 − 7 + 0,2 = 2,2 mit 45°.
// V = π·7,5²·16 − (π r² T − [A_seg·(T − z_k − r) + ⅔(r² − h²)^{3/2}]) − Fasenrest (Kegelstumpf − Zylinder über 0,5).
export function glatterKnopfVolumen() {
  const R = 7.5, H = 16, r = 6.2 / 2, h = 4.7 - r, T = 9, zk = 2.2;
  const seg = r * r * Math.acos(h / r) - h * Math.sqrt(r * r - h * h);
  const schluessel = seg * (T - zk - r) + (2 / 3) * (r * r - h * h) ** 1.5;
  const fase = (Math.PI * 0.5 / 3) * ((r + 0.5) ** 2 + (r + 0.5) * r + r * r) - Math.PI * r * r * 0.5;
  return Math.PI * R * R * H - (Math.PI * r * r * T - schluessel) - fase;
}
export const DREHKNOPF_SKRIPT = Object.freeze({
  ablauf: [
    "Eine Frage in Schleife: \"Ø H\" (z. B. \"12 16\"), Optionen \"vorlage=m|s|l|pedal|frei\", \"welle=d6|t18|t24|gemessen\", \"griff=glatt|rippen\", \"zeiger=oben|schuerze|keiner\", \"oben=flach|fase|rund\", \"schuerze=keine|fase\", \"tasche=keine|rogan|m7|frei\", \"lage=auto|fuss|kopf\"; Felder \"passung=0,1\", \"zugabe=0,2\", \"rillenTiefe=0,5\", \"zeigerBreite=0,9\", \"kerbenTiefe=0,8\", \"zeigerwinkel=90\", \"anzahl=8\", \"serienAbstand=5\", \"rippen=18\" …; \"fertig\" legt an",
  ],
  hinweise: [
    "Mit genau einem gewählten Drehknopf bearbeitet der Befehl ihn (die ganze Serie rechnet mit); ohne Dialog: erzeuger.setzen.",
    "Lochmaß = Nenn + Basis + Passung; Basis = Zugabe (Startwert 0,2) + Sitz der Welle (Rändel −0,3).",
    "Serie: N Körper mit EINEM gemeinsamen Körper-Handle, ein Verlaufsschritt; mittig um den Ursprung (Spalten ⌈√(1,2·N)⌉).",
    "Analytische Beispiele gelten für die Startwerte.",
  ],
  beispiele: [
    { antworten: ["12 16", "fertig"], ergebnis: "Drehknopf Eurorack M: Ø12, Schürze Ø14,5, 18 Rippen, Kerbe oben, H 16, Fuß unten", erwartet: { neu: 1, min: [-7.25, -7.25, 0], max: [7.25, 7.25, 16] } },
    { antworten: ["anzahl=8", "fertig"], ergebnis: "Serie aus 8 Knöpfen Eurorack M im Raster 4 × 2 (Abstand 5 mm), mittig um den Ursprung", erwartet: { neu: 8, min: [-36.5, -17, 0], max: [36.5, 17, 16] } },
    { antworten: ["griff=glatt", "zeiger=keiner", "oben=flach", "schuerze=keine", "15 16", "fertig"], ergebnis: "Glatter Knopf Ø15 × 16, D 6, Kopf unten (flacher Bohrungsboden nach oben offen)", erwartet: { neu: 1, volumen: glatterKnopfVolumen(), min: [-7.5, -7.5, 0], max: [7.5, 7.5, 16] } },
  ],
});

// ── Anmeldung ──────────────────────────────────────────────────────────────────────────────────────────────────

/** @param {Formwerk} fw */
export default function (fw) {
  const V = drehknopfVorgaben();
  const seite = (abschnitt, o) => ({ ort: "seite", abschnitt, ...o });
  const wahl = (key, werte, o) => fw.wahl(V[key], werte, o);
  const mass = (key, o) => fw.mm(V[key], o);
  // Plan und Dialog laufen im selben Ruf mit denselben Werten – der Plan wird dafür nur einmal gerechnet
  const plaene = new WeakMap();
  const planVon = (p) => {
    let r = plaene.get(p);
    if (!r) plaene.set(p, (r = drehknopfPlanen(p)));
    return r;
  };

  fw.erzeuger({
    art: DREHKNOPF_ART,
    version: DREHKNOPF_VERSION,
    name: "Drehknopf",
    // Reihenfolge: Wahlgruppen und Felder wie im Dialog bis 1.2 (Gruppen V W G M O S N P L; Felder Ø, Höhe, Form,
    // Passung, Zugabe, Welle, Griff, Zeiger, Serie). Keine Grenzen im Schema – die nennt fragen(p), geprüft wird im Plan.
    parameter: {
      vorlage: wahl("vorlage", VORLAGE_WERTE, { name: "Vorlage", taste: "v", ort: "leiste" }),
      welle: wahl("welle", WELLEN_IDS.map((w) => ({ wert: w, name: WELLEN[w].name, hinweis: WELLEN[w].unsicher })), { name: "Welle", taste: "w", ort: "leiste" }),
      griff: wahl("griff", [{ wert: "glatt", name: "glatt" }, { wert: "rippen", name: "Rippen" }], { name: "Griff", taste: "g", ort: "leiste" }),
      zeiger: wahl("zeiger", [{ wert: "oben", name: "Kerbe oben" }, { wert: "schuerze", name: "Schürzenlinie" }, { wert: "keiner", name: "keiner" }], { name: "Zeiger", taste: "m", ort: "leiste" }),
      oben: wahl("oben", [{ wert: "flach", name: "flach" }, { wert: "fase", name: "Fase" }, { wert: "rund", name: "rund", hinweis: "Fuß unten druckbar (auto)" }], seite(FORM, { name: "Oben", taste: "o" })),
      schuerze: wahl("schuerze", [{ wert: "keine", name: "keine" }, { wert: "fase", name: "Fase 45°" }], seite(FORM, { name: "Schürze", taste: "s" })),
      tasche: wahl("tasche", [{ wert: "keine", name: "keine" }, { wert: "rogan", name: "wie Rogan", hinweis: "Ø10,4 × 2,3" }, { wert: "m7", name: "M7 ganz", hinweis: "Ø12,5 × 2,5 (Mutter + Scheibe)" }, { wert: "frei", name: "frei" }], seite(WELLE, { name: "Tasche", taste: "n" })),
      durchmesser: mass("durchmesser", { name: "Ø" }),
      hoehe: mass("hoehe", { name: "Höhe" }),
      obenMass: mass("obenMass", seite(FORM, { name: "Rundung oben", schritt: 0.05 })),
      schuerzeDurchmesser: mass("schuerzeDurchmesser", seite(FORM, { name: "Schürze Ø", schritt: 0.5 })),
      schuerzeHoehe: mass("schuerzeHoehe", seite(FORM, { name: "Schürze Höhe", schritt: 0.1 })),
      // Zahl mit Auswahl: das Feld und die Wahl fester/Sitz/lockerer (Taste P) gleichen Namens
      passung: mass("passung", seite(PASSUNG, { name: "Passung ± (Ø)", schritt: 0.05, startwert: true, taste: "p", auswahl: PASSUNG_AUSWAHL })),
      lage: wahl("lage", [{ wert: "auto", name: "auto" }, { wert: "fuss", name: "Fuß unten" }, { wert: "kopf", name: "Kopf unten" }], seite(DRUCK, { name: "Lage", taste: "l" })),
      zugabe: mass("zugabe", seite(ZUGABEN, { name: "Loch (Ø, Basis = Zugabe + Sitz)", schritt: 0.05, startwert: true })),
      welleFrei: mass("welleFrei", seite(WELLE, { name: "Freie Wellenlänge", schritt: 0.5 })),
      abstand: mass("abstand", seite(WELLE, { name: "Abstand zur Buchse", schritt: 0.1 })),
      taschenDurchmesser: mass("taschenDurchmesser", seite(WELLE, { name: "Tasche Ø", schritt: 0.1 })),
      taschenTiefe: mass("taschenTiefe", seite(WELLE, { name: "Tasche Tiefe", schritt: 0.1 })),
      wellenDurchmesser: mass("wellenDurchmesser", seite(WELLE, { name: "Wellen-Ø", schritt: 0.01 })),
      dFlaeche: mass("dFlaeche", seite(WELLE, { name: "D-Fläche", schritt: 0.01 })),
      dLaenge: mass("dLaenge", seite(WELLE, { name: "D-Länge", schritt: 0.5 })),
      wellenFase: mass("wellenFase", seite(WELLE, { name: "Fase am Wellenende", schritt: 0.1 })),
      rippen: fw.anzahl(V.rippen, seite(GRIFF, { name: "Anzahl" })),
      rillenTiefe: mass("rillenTiefe", seite(GRIFF, { name: "Rillentiefe", schritt: 0.025, startwert: true })),
      zeigerwinkel: fw.grad(V.zeigerwinkel, seite(ZEIGER, { name: "Winkel zur Fläche", schritt: 90 })),
      zeigerBreite: mass("zeigerBreite", seite(ZEIGER, { name: "Breite", schritt: 0.1, startwert: true })),
      kerbenTiefe: mass("kerbenTiefe", seite(ZEIGER, { name: "Kerbentiefe", schritt: 0.1, startwert: true })),
      anzahl: fw.anzahl(V.anzahl, seite(SERIE, { name: "Anzahl" })),
      serienAbstand: mass("serienAbstand", seite(SERIE, { name: "Abstand", schritt: 0.5 })),
      // Versteckte Spiegel für normalisieren: zuletzt angewandte Vorlage, Ø und Welle; „aus 0.8 übernommen“ (Migration)
      vorlageAngewandt: wahl("vorlageAngewandt", VORLAGEN, { versteckt: true }),
      durchmesserAngewandt: mass("durchmesserAngewandt", { versteckt: true }),
      welleAngewandt: wahl("welleAngewandt", WELLEN_IDS, { versteckt: true }),
      uebernommen: fw.text(V.uebernommen, { max: 500, versteckt: true }),
    },
    hinweis: DREHKNOPF_HINWEIS,
    // Maß-Etiketten: Breite und Tiefe sind der Durchmesser (gekoppelt), Höhe die Höhe
    masse: { x: { param: "durchmesser", faktor: 1 }, y: { param: "durchmesser", faktor: 1 }, z: { param: "hoehe", faktor: 1 } },
    mehrteilVorschau: true, // Serie: N Vorschaukörper mit demselben Körper, beim Bearbeiten Originale ausgeblendet
    katalog: { ...DREHKNOPF_KATALOG, suchbegriffe: [...DREHKNOPF_KATALOG.suchbegriffe] },
    taste: "k",
    hilfe: { ablauf: DREHKNOPF_SKRIPT.ablauf, hinweise: DREHKNOPF_SKRIPT.hinweise },
    beispiele: DREHKNOPF_SKRIPT.beispiele,
    normalisieren: drehknopfNormalisieren,
    plan(p) {
      const r = planVon(p);
      if (!r.ok) throw fw.fehler(r.fehler, r.feld);
      return { plan: r.plan, info: r.info, hinweise: r.hinweise };
    },
    fragen: (p) => drehknopfFragen(p, planVon(p)),
    bauen: (plan, kern, o) => drehknopfBauen(kern, plan, o),
  });
}
