// F03 / W3-6: reiner Planer. Kein Kern, UI oder Zustand. Seit F13 (0.8.6) ohne Druckerprofil: Zugabe, Rillentiefe,
// Zeigerbreite und Kerbentiefe sind Parameter mit Startwert; Höhen gelten wie eingegeben (kein Schichtraster), die
// Linienregeln (Nut, Steg, Mindestwand) rechnen mit der festen Linie 0,45 der Startwerte.
import { STARTWERTE } from "../daten/startwerte.ts";
import { KNOPF_TASCHEN, KNOPF_VORLAGEN, WELLEN, type KnopfVorlageId, type WellenId } from "../daten/wellen.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import { bogenDurch, pappusVolumen, type DrehProfil, type P2 } from "./drehprofil.ts";

// Feste Linienregeln (Startwerte, F13 §1.2): eine Linie 0,45 – Mindestwand = Steg = 2 Linien (0,9), Nut ≥ 1,5 Linien
export const LINIE = STARTWERTE.grenze.wand / 2;
export const MIN_WAND = STARTWERTE.grenze.wand;
export const DECKEL_MIN = 1.5; // F03: Deckel über der Dachspitze ≥ max(1,5; 4 Schichten 0,8)
export const PASSUNG_STUFE = STARTWERTE.spiel.knopfStufe; // Passung fester/lockerer: ±0,1 auf den Ø
// Serie: Reihen etwas breiter als tief (Spalten = ⌈√(n · 1,2)⌉, 8 Knöpfe → 4 × 2)
export const SERIE_BREITE = 1.2;

export interface KnopfParameter {
  vorlage: KnopfVorlageId;
  durchmesser: number; hoehe: number;
  oben: "flach" | "fase" | "rund"; obenMass: number;
  schuerze: "keine" | "fase"; schuerzeDurchmesser: number; schuerzeHoehe: number;
  welle: WellenId; wellenDurchmesser: number; dFlaeche: number; dLaenge: number; wellenFase: number;
  welleFrei: number; abstand: number;
  tasche: "keine" | "rogan" | "m7" | "frei"; taschenDurchmesser: number; taschenTiefe: number;
  passung: number; zugabe: number;
  griff: "glatt" | "rippen"; rillenTiefe: number; rippen: number;
  zeiger: "oben" | "schuerze" | "keiner"; zeigerwinkel: number; zeigerBreite: number; kerbenTiefe: number;
  lage: "auto" | KnopfLage;
  anzahl: number; serienAbstand: number;
}
export interface RillenMasse { radius: number; mitte: number; nut: number; steg: number }
export function rillenMasse(d: number, t: number, n: number): RillenMasse {
  const r = d / 2, radius = Math.PI * d / (4 * n), mitte = r + radius - t;
  const nut = mitte > 0 ? 2 * r * Math.acos(Math.max(-1, Math.min(1, (r * r + mitte * mitte - radius * radius) / (2 * r * mitte)))) : 0;
  return { radius, mitte, nut, steg: Math.PI * d / n - nut };
}
export function rippenMaximum(d: number, t: number, b: number): number {
  let max = 0;
  // Nut+Steg ≥3,5b liefert eine sichere endliche Obergrenze, auch für freie Ø.
  for (let n = 3; n <= Math.floor(Math.PI * d / (3.5 * b)); n++) {
    const m = rillenMasse(d, t, n);
    if (t <= m.radius + 1e-9 && m.nut >= 1.5 * b - 1e-9 && m.steg >= 2 * b - 1e-9) max = n;
  }
  return max;
}
export function knopfVorgaben(vorlage: KnopfVorlageId = "m"): KnopfParameter {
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
export type KnopfWerkzeug =
  | { art: "bohrung"; profil: DrehProfil; schluessel: { profil: DrehProfil; halbBreite: number; winkel: number } | null }
  | { art: "rille"; profil: DrehProfil; mitte: number; winkel: number }
  | { art: "zeiger"; min: [number, number, number]; max: [number, number, number] };
export interface KnopfPlan {
  gueltig: boolean; parameter: KnopfParameter;
  fehler: PlanMeldung[]; warnungen: PlanMeldung[]; info: { text: string; quelle: string }[];
  basis: number; basisQuelle: string; lochDurchmesser: number; lochFlaeche: number;
  hoehe: number; lage: KnopfLage; M_lage: Matrix4;
  bohrtiefe: number; dachansatz: number; spitze: number; deckel: number; deckelMin: number; abstand: number;
  dMin: number; tMin: number; tMax: number; nMax: number; rillen: RillenMasse | null; rillenPhase: number;
  kerbenTiefe: number; taschenwand: number; wand: number;
  kontur: DrehProfil; bohrprofil: DrehProfil; werkzeuge: KnopfWerkzeug[];
  serienOrte: P2[]; huellvolumen: number; // obere Grenze, ausdrücklich kein Boolean-Volumen
}
const linien = (punkte: P2[]): DrehProfil => ({ start: punkte[0], segmente: punkte.slice(1).map((nach) => ({ art: "linie", nach })) });
export const textZahl = (x: number) => String(Math.round(x * 1000) / 1000).replace(".", ",");
const r9 = (x: number) => Math.round(x * 1e9) / 1e9;


type Bereich = (feld: keyof KnopfParameter, min: number, max: number, ganz?: boolean) => void;
type Melden = (feld: string, text: string) => void;
export interface WellenLoch {
  welle: (typeof WELLEN)[WellenId]; nenn: number; flaeche: number; fase: number; dLaenge: number;
  basis: number; basisQuelle: string; loch: number; s: number; rWirk: number;
}
// Lochmaß = Nenn + Basis + Passung (F03 §4.1 Schritt 2), Basis = Zugabe + Sitz der Welle. `bereich` prüft die
// gemessenen Wellenmaße (und setzt nach einem Fehler endliche Ersatzwerte), die Passung prüft der Aufrufer.
export function wellenLoch(a: KnopfParameter, bereich: Bereich, warn: Melden, meldung: Melden): WellenLoch {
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

export function knopfPlan(eingabe: Partial<KnopfParameter>): KnopfPlan {
  const a = { ...knopfVorgaben(eingabe.vorlage), ...eingabe };
  const fehler: PlanMeldung[] = [], warnungen: PlanMeldung[] = [], info: KnopfPlan["info"] = [];
  const meldung = (feld: string, text: string) => fehler.push({ feld, text });
  const warn = (feld: string, text: string) => warnungen.push({ feld, text });
  const bereich = (feld: keyof KnopfParameter, min: number, max: number, ganz = false) => {
    const x = a[feld];
    if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max || (ganz && !Number.isInteger(x))) {
      meldung(feld, `${feld}: ${min} … ${max}${ganz ? ", ganzzahlig" : ""}`);
      // Nach Fehler mit endlichen Ersatzwerten weiterplanen; gueltig bleibt false.
      (a as unknown as Record<string, unknown>)[feld] = min;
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
  const lage: KnopfLage = a.lage === "auto" ? (a.oben === "rund" ? "fuss" : "kopf") : a.lage;
  const H = a.hoehe;
  info.push({ text: `Loch Ø${textZahl(loch)}, Fläche ${textZahl(s)}`, quelle: `${basisQuelle}${a.passung ? `, Passung ${a.passung > 0 ? "+" : ""}${textZahl(a.passung)}` : ""}; ${w.quelle}` });

  // Reihenfolge F03: Tiefe → n_max → Mindestdurchmesser. Nie erst n begrenzen.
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
  const aussen = linien([[Rs, 0], ...(hs ? [[Rs, hs], [R, za]] as P2[] : []), [R, H - obenMass]]);
  if (a.oben === "rund") {
    const k = obenMass / Math.sqrt(2);
    aussen.segmente.push({ art: "bogen", ueber: [R - obenMass + k, H - obenMass + k], nach: [R - obenMass, H] });
  } else if (a.oben === "fase") aussen.segmente.push({ art: "linie", nach: [R - obenMass, H] });
  aussen.segmente.push({ art: "linie", nach: [0, H] });
  const kontur: DrehProfil = { start: [0, 0], segmente: [{ art: "linie", nach: aussen.start }, ...aussen.segmente, { art: "linie", nach: [0, 0] }] };
  // Nur die offene Eintrittsseite erweitern: Radien der Passflächen bleiben r bzw. rt.
  const u = OFFEN_UEBERSTAND;
  const bohrRand: P2[] = rt ? [[rt, -u], [rt, tt], [r, endeEinfuehrung]] : [[r + 0.5 + u, -u], [r, 0.5]];
  bohrRand.push([r, Tc]);
  if (lage === "fuss") bohrRand.push([0, spitze]);
  else bohrRand.push([0, T]);
  const bohrprofil = linien([[0, -u], ...bohrRand, [0, -u]]);
  const bohrSeite = linien([...(rt ? [[rt, 0], [rt, tt], [r, endeEinfuehrung]] as P2[] : [[r + 0.5, 0], [r, 0.5]] as P2[]), [r, Tc], [0, spitze]]);
  const taschenwand = rt ? rzWand(aussen, [linien([[rt, 0], [rt, tt], [r, endeEinfuehrung]])]) : Infinity;
  // Innenprofil gegen Außenprofil, zusätzlich Rippenboden gegen wirksamen Wellendurchmesser.
  const wand = Math.min(rzWand(aussen, [bohrSeite]), R - (rillen ? a.rillenTiefe : 0) - rWirk);
  if (taschenwand < MIN_WAND - 1e-9) meldung("tasche", `Taschenwand ${textZahl(taschenwand)} kleiner als ${textZahl(MIN_WAND)} (r,z)`);
  else if (wand < MIN_WAND - 1e-9) meldung("durchmesser", `Wand ${textZahl(wand)} kleiner als ${textZahl(MIN_WAND)} (r,z)`);
  // Die Kerbe beginnt bei 0,3R, nicht auf der Achse über der Dachspitze.
  if (a.zeiger === "oben" && rzWand(linien([[0.3 * R, H - d], [R, H - d]]), [bohrSeite]) < MIN_WAND - 1e-9) meldung("hoehe", "Zu wenig Wand zwischen Zeigerkerbe und Bohrung");

  // Schlüssel: Unterkante an der Wand z_k = T − D-Länge + 0,2, 45° nach innen. Die 45°-Schräge darf nicht auf der
  // 45°-Einführfase bzw. der Taschendecke liegen (sonst Berührlinie, §1.3 Nr. 10): mit Tasche beginnt der Schlüssel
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
  const werkzeuge: KnopfWerkzeug[] = [{ art: "bohrung", profil: bohrprofil, schluessel }];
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
    // Restwand, fast tangentiale Werkzeugflächen – §1.3 Nr. 10), endet sie 0,3 vor dem Rillengrund (R − t).
    let xEnde = R + u;
    if (rillen && rillen.mitte * Math.sin(Math.PI / a.rippen) - rillen.radius - a.zeigerBreite / 2 < NAHT_ABSTAND - 1e-9) {
      xEnde = R - a.rillenTiefe - NAHT_ABSTAND;
      info.push({ text: `Kerbe endet bei r ${textZahl(xEnde)} vor den Rillen (Steg ${textZahl(rillen.steg)} für Breite ${textZahl(a.zeigerBreite)} + 2 × 0,3 zu schmal)`, quelle: "F03 §4.4, Tangential-Regel" });
      if (xEnde - 0.3 * R < 2 * b) meldung("zeigerBreite", "Kerbe oben hat neben den Rillen keinen Platz – Zeiger schmaler, weniger Rippen oder keiner");
    }
    werkzeuge.push({ art: "zeiger", min: [0.3 * R, -a.zeigerBreite / 2, H - d], max: [xEnde, a.zeigerBreite / 2, H + u] });
  }
  if (a.zeiger === "schuerze") {
    if (!hs) meldung("zeiger", "Schürzenlinie braucht eine Schürze");
    else werkzeuge.push({ art: "zeiger", min: [R + 0.3, -a.zeigerBreite / 2, -u], max: [Rs + u, a.zeigerBreite / 2, za + u] });
  }
  warnungen.push(...ueberhaenge(a.oben, lage));
  const serienOrte: P2[] = [], pitch = 2 * Rs + a.serienAbstand;
  const spalten = Math.max(1, Math.ceil(Math.sqrt(a.anzahl * SERIE_BREITE) - 1e-9));
  for (let i = 0; i < a.anzahl; i++) serienOrte.push([Rs + (i % spalten) * pitch, Rs + Math.floor(i / spalten) * pitch]);
  info.push({ text: `T ${textZahl(T)}, Ansatz ${textZahl(Tc)}, Spitze ${textZahl(spitze)}, Deckel ${textZahl(deckel)}, Abstand ${textZahl(abstand)}`, quelle: "F03 Anschlagrechnung, 45°-Dach" });
  if (rillen) info.push({ text: `Nut ${textZahl(rillen.nut)} ≥ ${textZahl(1.5 * b)}, Steg ${textZahl(rillen.steg)} ≥ ${textZahl(2 * b)}`, quelle: "feste Linienregeln (Linie 0,45)" });
  const huellvolumen = pappusVolumen(kontur);
  info.push({ text: `Hülle ${textZahl(Math.round(huellvolumen / 100) / 10)} cm³ (ohne Abzüge)`, quelle: "Pappus; fertiges Boolean-Volumen erst beim Bauen" });
  return { gueltig: fehler.length === 0, parameter: a, fehler, warnungen, info, basis, basisQuelle, lochDurchmesser: loch, lochFlaeche: s,
    hoehe: H, lage, M_lage: lageMatrix(lage, H), bohrtiefe: T, dachansatz: Tc, spitze, deckel, deckelMin, abstand,
    dMin, tMin, tMax, nMax, rillen, rillenPhase: phase, kerbenTiefe: d, taschenwand, wand, kontur, bohrprofil, werkzeuge, serienOrte, huellvolumen };
}

// ── Reine Regeln für F03 / G5 (früher werkzeuge/druckregeln.ts). Maße in mm, in Knopfkoordinaten. ──────────────

export type KnopfLage = "fuss" | "kopf";
export interface PlanMeldung { feld: string; text: string }
export const NAHT_ABSTAND = 0.3;
// Gesamtplan §1.3 Nr.10 präzisiert F03: offene Enden 0,5 nach außen; Passflächen bleiben exakt.
export const OFFEN_UEBERSTAND = 0.5;
export const lageMatrix = (lage: KnopfLage, h: number): Matrix4 => lage === "fuss"
  ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  : [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, h, 1];

export function ueberstand(radial: number, kappen: readonly { z: number; radius: readonly [number, number] }[], naehte: readonly P2[]): PlanMeldung[] {
  const m: PlanMeldung[] = [];
  if (!Number.isFinite(radial) || radial < NAHT_ABSTAND - 1e-9) m.push({ feld: "werkzeug", text: "Radialer Überstand kleiner als 0,3" });
  for (const k of kappen) for (const [r, z] of naehte) {
    if (r >= k.radius[0] && r <= k.radius[1] && Math.abs(z - k.z) < NAHT_ABSTAND - 1e-9) m.push({ feld: "naht", text: "Werkzeugkappe weniger als 0,3 von Konturnaht" });
  }
  return m;
}
export function nahtMass(mass: number, hoehe: number, kappen: readonly number[]): number {
  // Naht z=H−Maß nach unten verschieben; Werkzeugkappen bleiben auf ihrem Raster.
  let z = hoehe - mass;
  for (;;) {
    const k = kappen.find((k) => Math.abs(z - k) < NAHT_ABSTAND - 1e-9);
    if (k === undefined) return hoehe - z;
    z = k - NAHT_ABSTAND;
  }
}

const minus = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const kreuz = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
function punktStrecke(p: P2, a: P2, b: P2): number {
  const v = minus(b, a), d = v[0] ** 2 + v[1] ** 2;
  const t = d ? Math.max(0, Math.min(1, ((p[0] - a[0]) * v[0] + (p[1] - a[1]) * v[1]) / d)) : 0;
  return Math.hypot(p[0] - a[0] - t * v[0], p[1] - a[1] - t * v[1]);
}
export function streckenAbstand(a: P2, b: P2, c: P2, d: P2): number {
  const v = minus(b, a), w = minus(d, c), q = minus(c, a), den = kreuz(v, w);
  if (Math.abs(den) > 1e-12) {
    const t = kreuz(q, w) / den, u = kreuz(q, v) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(punktStrecke(a, c, d), punktStrecke(b, c, d), punktStrecke(c, a, b), punktStrecke(d, a, b));
}
// Offene Konturstücke: keine künstliche Schließkante! Eintritt und Achse werden vom Aufrufer ausgelassen.
// Bögen werden mit garantierter Sehnenabweichung ≤ 1e-4 angenähert, die Abstandsschranke ist konservativ.
const SEHNEN_FEHLER = 1e-4;
function strecken(p: DrehProfil): [P2, P2, number][] {
  const kanten: [P2, P2, number][] = [];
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
        const nach: P2 = i === n ? s.nach : [g.mitte[0] + g.radius * Math.cos(w), g.mitte[1] + g.radius * Math.sin(w)];
        kanten.push([von, nach, SEHNEN_FEHLER]); von = nach;
      }
    }
    a = s.nach;
  }
  return kanten;
}
export function rzWand(kontur: DrehProfil, werkzeugprofile: readonly DrehProfil[]): number {
  const a = strecken(kontur);
  let wand = Infinity;
  for (const p of werkzeugprofile) {
    const b = strecken(p);
    for (const [u, v, ea] of a) for (const [x, y, eb] of b) wand = Math.min(wand, streckenAbstand(u, v, x, y) - ea - eb);
  }
  return Math.max(0, wand);
}
export function ueberhaenge(oben: "flach" | "fase" | "rund", lage: KnopfLage): PlanMeldung[] {
  // Alle übrigen MVP-Enden (Tasche, Dach, Rillen, Schlüssel, Schürze) sind konstruktiv 45°.
  return oben === "rund" && lage === "kopf" ? [{ feld: "lage", text: "Rundung am Boden – Überhang, Fuß unten wählen" }] : [];
}
