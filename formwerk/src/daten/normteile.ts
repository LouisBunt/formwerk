// Normteile für Schraubverbindungen im 3D-Druck: Tabelle M2…M8 (Durchgang, Kernloch, Köpfe mit Senkungen,
// Muttern, Scheiben, Einschmelzmuttern) und die Umrechnung in konkrete Lochmaße samt Zugaben.
// Rein und ohne Imports, damit Befehl, Erzeuger, Fernsteuerung und Tests dieselben Zahlen sehen.
// Werte aus entwurf/normteile-recherche.json; wo die Entwürfe sich widersprechen, gilt entwurf/kritik.md §2/§3.
// Alle Maße in mm. Die Tabelle beschreibt das ideal gefertigte Loch – was der Druck daraus macht, gleicht die
// Zugabe aus (seit F13 ein normaler Parameter mit Startwert, daten/startwerte.ts; Maße gelten wie eingegeben,
// Tiefen werden nicht mehr auf Schichten gerundet).

export const GROESSEN = ["M2", "M2.5", "M3", "M4", "M5", "M6", "M8"] as const;
export type Groesse = (typeof GROESSEN)[number];

// „gewinde“ hat die Unteroption GewindeArt; die Passung gilt nur für Durchgang bzw. Schaft (kritik §1.2 Nr. 15)
export const LOCH_TYPEN = ["durchgang", "zylinderkopf", "linsenkopf", "senkkopf", "mutter", "einschmelz", "gewinde"] as const;
export type LochTyp = (typeof LOCH_TYPEN)[number];
export const KOPF_TYPEN = ["zylinderkopf", "linsenkopf", "senkkopf"] as const satisfies readonly LochTyp[];

export const PASSUNGEN = ["eng", "normal", "lose"] as const; // ISO 273 fein / mittel / grob
export type Passung = (typeof PASSUNGEN)[number];
export const GEWINDE_ARTEN = ["schneiden", "eindrehen"] as const;
export type GewindeArt = (typeof GEWINDE_ARTEN)[number];

export const TYP_NAMEN: Readonly<Record<LochTyp, string>> = {
  durchgang: "Durchgang",
  zylinderkopf: "Zylinderkopf",
  linsenkopf: "Linsenkopf",
  senkkopf: "Senkkopf",
  mutter: "Mutterfalle",
  einschmelz: "Einschmelzmutter",
  gewinde: "Gewinde",
};
export const PASSUNG_NORM: Readonly<Record<Passung, "fein" | "mittel" | "grob">> = { eng: "fein", normal: "mittel", lose: "grob" };

// Zugaben: + mm auf Durchmesser bzw. Tiefe (negativ erlaubt, falls der Druck zu große Löcher liefert); Startwerte in
// daten/startwerte.ts (Gruppe „zugabe“). opferschicht: Dicke der Opferschicht über Taschen, die zum Boden zeigen.
export interface Zugabe {
  loch: number; // Durchgang / Schaft
  kopf: number; // Senkung für Zylinder-, Linsen- und Senkkopf
  kopfTiefe: number; // Tiefe der Zylindersenkung
  sechskant: number; // Schlüsselweite der Mutterfalle
  mutterTiefe: number;
  einschmelz: number; // Loch für die Einschmelzmutter
  kernloch: number; // Gewinde schneiden und direkt eindrehen
  opferschicht: number;
}
export const ZUGABE_NAMEN = ["loch", "kopf", "kopfTiefe", "sechskant", "mutterTiefe", "einschmelz", "kernloch", "opferschicht"] as const satisfies readonly (keyof Zugabe)[];
// Reine Normwerte: für Tests, Vergleiche und als Ausgangspunkt (Opferschicht 0 = keine eigene Angabe)
export const KEINE_ZUGABE: Readonly<Zugabe> = Object.freeze({
  loch: 0, kopf: 0, kopfTiefe: 0, sechskant: 0, mutterTiefe: 0, einschmelz: 0, kernloch: 0, opferschicht: 0,
});
// Schalter „Zugaben aus (Normmaß)“ (Slicer mit eigener Lochkompensation): Maße wie Norm; die Opferschicht bleibt,
// weil sie kein Ausgleich ist, sondern ein Bauteil.
export const ohneZugaben = (z: Zugabe): Zugabe => ({ ...KEINE_ZUGABE, opferschicht: z.opferschicht });

export interface NormZeile {
  d: number; // Nenndurchmesser
  steigung: number; // Regelgewinde
  durchgang?: { fein: number; mittel: number; grob: number }; // ISO 273 (H12/H13/H14)
  kernloch?: number; // ISO 2306, Gewinde schneiden
  eindrehen?: { d: number; belegt: boolean }; // Startwert direkt eingedrehte Schraube; belegt = gemessen statt hochgerechnet
  zylinderkopf?: { dk: number; k: number; senkD: number; senkT: number }; // ISO 4762 + Flachsenkung DIN 974-1
  senkkopf?: { dk: number; k: number; senkD: number; din74: boolean }; // ISO 10642 (dk theor. max) + Senkung DIN 74:2003
  linsenkopf?: { dk: number; k: number; norm: boolean }; // ISO 7380-1; norm false = Herstellerwert
  mutter?: { sw: number; e: number; m: number }; // ISO 4032, e = e min (Fasen)
  mutterFlach?: { sw: number; m: number }; // ISO 4035
  scheibe?: { d2: number; h: number }; // ISO 7089
  einschmelz?: { d: number; l: number; d1: number; wand: number; quelle: string }; // Loch D3 × Länge, Außen D1, Mindestwand
}

const tiefFrieren = <T>(o: T): T => {
  if (o && typeof o === "object") for (const w of Object.values(o)) tiefFrieren(w);
  return Object.freeze(o);
};

// Quellen (Links und Unsicherheiten in entwurf/normteile-recherche.json): ISO 273, 4762, 10642, 7380-1, 4032,
// 4035, 7089 über fasten.it und Schrauben-Lexikon; DIN 974-1 und DIN 74:2003 über Ifanger-Katalog VFL und
// neue-physik.de; ISO 2306 über amesweb; Einschmelzmuttern nach ruthex-Datenblättern (D3 = Loch, D1 = außen,
// W = Mindestwand); eindrehen M2–M4 nach Bambu-Lab-Messungen („How to Design Screw Holes for 3D Printing“),
// einheitlich PLA Basic, Spalte „horizontal“ (normteile-fdm.md: Achse Z): 2,10 / 2,50 / 2,90 / 3,75.
// Die Recherche-JSON hat für M2/M2,5 2,0 und 2,45 (PETG-HF-Wert bzw. keiner der Messwerte) – hier korrigiert.
// Senkkopf M2/M2,5: ISO 10642 nennt sie erst in neueren Ausgaben (Herstellerwerte), DIN 74 gar nicht.
// Senkung = dk theoretisch – die Werte aus dem Bohrungs-Entwurf (3,8/4,7, ISO 7046 Ist-Maß) wären zu klein.
// Linsenkopf M2/M2,5: ISO 7380-1 beginnt bei M3, Werte von accu-components.
// Eindrehen M5–M8: nach Faustformel Flankendurchmesser + 0,2 hochgerechnet, nicht gemessen.
export const NORMTEILE: Readonly<Record<Groesse, Readonly<NormZeile>>> = tiefFrieren({
  M2: {
    d: 2, steigung: 0.4,
    durchgang: { fein: 2.2, mittel: 2.4, grob: 2.6 }, kernloch: 1.6, eindrehen: { d: 2.1, belegt: true },
    zylinderkopf: { dk: 3.8, k: 2, senkD: 4.4, senkT: 2.4 },
    senkkopf: { dk: 4.7, k: 1.35, senkD: 4.7, din74: false },
    linsenkopf: { dk: 3.5, k: 1.3, norm: false },
    mutter: { sw: 4, e: 4.32, m: 1.6 }, mutterFlach: { sw: 4, m: 1.2 }, scheibe: { d2: 5, h: 0.3 },
    einschmelz: { d: 3.2, l: 4, d1: 3.6, wand: 1.3, quelle: "ruthex M2×4" },
  },
  "M2.5": {
    d: 2.5, steigung: 0.45,
    durchgang: { fein: 2.7, mittel: 2.9, grob: 3.1 }, kernloch: 2.05, eindrehen: { d: 2.5, belegt: true },
    zylinderkopf: { dk: 4.5, k: 2.5, senkD: 5.5, senkT: 2.9 },
    senkkopf: { dk: 5.88, k: 1.69, senkD: 5.88, din74: false },
    linsenkopf: { dk: 4.7, k: 1.5, norm: false },
    mutter: { sw: 5, e: 5.45, m: 2 }, mutterFlach: { sw: 5, m: 1.6 }, scheibe: { d2: 6, h: 0.5 },
    // gleicher Körper wie M3 – das Loch ist 4,0, nicht 3,6 (kritik §1.2 Nr. 4)
    einschmelz: { d: 4, l: 5.7, d1: 4.6, wand: 1.6, quelle: "ruthex M2,5×5,7" },
  },
  M3: {
    d: 3, steigung: 0.5,
    durchgang: { fein: 3.2, mittel: 3.4, grob: 3.6 }, kernloch: 2.5, eindrehen: { d: 2.9, belegt: true },
    zylinderkopf: { dk: 5.5, k: 3, senkD: 6.5, senkT: 3.4 },
    senkkopf: { dk: 6.72, k: 1.86, senkD: 6.94, din74: true },
    linsenkopf: { dk: 5.7, k: 1.65, norm: true },
    mutter: { sw: 5.5, e: 6.01, m: 2.4 }, mutterFlach: { sw: 5.5, m: 1.8 }, scheibe: { d2: 7, h: 0.5 },
    einschmelz: { d: 4, l: 5.7, d1: 4.6, wand: 1.6, quelle: "ruthex M3×5,7" },
  },
  M4: {
    d: 4, steigung: 0.7,
    durchgang: { fein: 4.3, mittel: 4.5, grob: 4.8 }, kernloch: 3.3, eindrehen: { d: 3.75, belegt: true },
    zylinderkopf: { dk: 7, k: 4, senkD: 8, senkT: 4.4 },
    senkkopf: { dk: 8.96, k: 2.48, senkD: 9.18, din74: true },
    linsenkopf: { dk: 7.6, k: 2.2, norm: true },
    mutter: { sw: 7, e: 7.66, m: 3.2 }, mutterFlach: { sw: 7, m: 2.2 }, scheibe: { d2: 9, h: 0.8 },
    einschmelz: { d: 5.6, l: 8.1, d1: 6.3, wand: 2.1, quelle: "ruthex M4×8,1" },
  },
  M5: {
    d: 5, steigung: 0.8,
    durchgang: { fein: 5.3, mittel: 5.5, grob: 5.8 }, kernloch: 4.2, eindrehen: { d: 4.7, belegt: false },
    zylinderkopf: { dk: 8.5, k: 5, senkD: 10, senkT: 5.4 },
    senkkopf: { dk: 11.2, k: 3.1, senkD: 11.47, din74: true },
    linsenkopf: { dk: 9.5, k: 2.75, norm: true },
    mutter: { sw: 8, e: 8.79, m: 4.7 }, mutterFlach: { sw: 8, m: 2.7 }, scheibe: { d2: 10, h: 1 },
    einschmelz: { d: 6.4, l: 9.5, d1: 7.1, wand: 2.6, quelle: "ruthex M5×9,5" },
  },
  M6: {
    d: 6, steigung: 1,
    durchgang: { fein: 6.4, mittel: 6.6, grob: 7 }, kernloch: 5, eindrehen: { d: 5.55, belegt: false },
    zylinderkopf: { dk: 10, k: 6, senkD: 11, senkT: 6.4 },
    senkkopf: { dk: 13.44, k: 3.72, senkD: 13.71, din74: true },
    linsenkopf: { dk: 10.5, k: 3.3, norm: true },
    // ISO 4032 m = 5,2 (nicht DIN 934 mit 5,0)
    mutter: { sw: 10, e: 11.05, m: 5.2 }, mutterFlach: { sw: 10, m: 3.2 }, scheibe: { d2: 12, h: 1.6 },
    einschmelz: { d: 8, l: 12.7, d1: 8.7, wand: 3.3, quelle: "ruthex M6×12,7" },
  },
  M8: {
    d: 8, steigung: 1.25,
    durchgang: { fein: 8.4, mittel: 9, grob: 10 }, kernloch: 6.8, eindrehen: { d: 7.4, belegt: false },
    zylinderkopf: { dk: 13, k: 8, senkD: 15, senkT: 8.6 },
    senkkopf: { dk: 17.92, k: 4.96, senkD: 18.25, din74: true },
    linsenkopf: { dk: 14, k: 4.4, norm: true },
    mutter: { sw: 13, e: 14.38, m: 6.8 }, mutterFlach: { sw: 13, m: 4 }, scheibe: { d2: 16, h: 1.6 },
    // CNC Kitchen M8 hätte 9,7 – Herstellerwahl ist offen (kritik, offene Fragen)
    einschmelz: { d: 9.6, l: 12.7, d1: 10.1, wand: 4.5, quelle: "ruthex M8×12,7" },
  },
});

// Einschmelzmutter im Sackloch: Platz für die verdrängte Schmelze unter dem Einsatz (kritik §2)
export const EINSATZ_ZUSCHLAG = 0.8;
// 45°-Einführfase am Eintritt von Einsatz- und Gewindelöchern (zentriert Einsatz bzw. Schraubenanfang)
export const EINFUEHRFASE = 0.3;

export class NormFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "NormFehler";
  }
}

export interface LochOptionenNorm {
  passung?: Passung; // Standard „normal“
  gewindeArt?: GewindeArt; // nur bei „gewinde“, Standard „schneiden“
  mutterFlach?: boolean; // ISO 4035 statt ISO 4032 (Mutterfalle und mitMutter)
  mitMutter?: boolean; // nur Kopftypen: Mutterfalle auf der Gegenseite des Kopfs (Geometrie: bohrgeometrie.ts)
}

export interface LochMasse {
  groesse: Groesse;
  typ: LochTyp;
  passung: Passung | null; // null, wo keine Passung wirkt (gewinde)
  gewindeArt: GewindeArt | null;
  opferschicht: number; // Dicke der Opferschicht (aus der Zugabe; 0 = Vorgabe der Bohrgeometrie)
  // Durchgang bzw. Schaft unter Kopf, Mutter und Einsatz; bei „gewinde“ das Kern- bzw. Eindrehloch
  schaft: { d: number; norm: number; quelle: string };
  // zylinder: Flachsenkung d × tiefe · kegel: 90°-Senkung mit Ø d an der Oberfläche, tiefe bis zum Schaft
  kopf?: { form: "zylinder" | "kegel"; d: number; norm: number; tiefe: number; tiefeNorm: number; winkel?: number; quelle: string };
  // e = Eckmaß der gedruckten Tasche (sw·2/√3), nicht ISO-e-min – für Wandprüfungen
  mutter?: { sw: number; norm: number; e: number; tiefe: number; tiefeNorm: number; flach: boolean; quelle: string };
  einsatz?: { d: number; norm: number; tiefe: number; laenge: number; aussenD: number; wandMin: number; quelle: string };
  fase: number; // 45°-Einführfase am Eintritt (radial), 0 = keine
  hinweise: string[];
}

export function groesseAus(x: unknown): Groesse | null {
  const t = typeof x === "number" ? `M${x}` : typeof x === "string" ? x.trim().toUpperCase().replace(",", ".") : "";
  const g = t.startsWith("M") ? t : `M${t}`;
  return (GROESSEN as readonly string[]).includes(g) ? (g as Groesse) : null;
}
export const groesseText = (g: Groesse) => g.replace(".", ","); // Anzeige „M2,5“, Wahl-Wert bleibt „M2.5“
export const zahl = (x: number) => String(Math.round(x * 100) / 100).replace(".", ","); // 3,6 · 7,14 · 4

const istTyp = (t: unknown): t is LochTyp => (LOCH_TYPEN as readonly unknown[]).includes(t);
const zeileVon = (g: unknown): NormZeile | undefined => (typeof g === "string" && Object.hasOwn(NORMTEILE, g) ? NORMTEILE[g as Groesse] : undefined);

// Prüft dieselben Eingaben wie lochMasse (auch Passung und Gewindeart, die von außen – Fern/MCP,
// gespeicherte Einstellungen – ungültig ankommen können): lochMasse wirft genau dann, wenn hier false steht
// (bei gültigen Zugaben).
export function verfuegbar(groesse: Groesse, typ: LochTyp, optionen: LochOptionenNorm = {}): boolean {
  const z = zeileVon(groesse);
  const o = optionen ?? {};
  if (!z || !istTyp(typ) || !gueltigeOptionen(o)) return false;
  const mutter = o.mutterFlach ? z.mutterFlach : z.mutter;
  switch (typ) {
    case "durchgang":
      return !!z.durchgang;
    case "zylinderkopf":
    case "linsenkopf":
    case "senkkopf":
      return !!z.durchgang && !!z[typ] && (typ !== "linsenkopf" || !!z.zylinderkopf) && (!o.mitMutter || !!mutter);
    case "mutter":
      return !!z.durchgang && !!mutter;
    case "einschmelz":
      return !!z.durchgang && !!z.einschmelz;
    case "gewinde":
      return (o.gewindeArt ?? "schneiden") === "eindrehen" ? !!z.eindrehen : z.kernloch !== undefined;
  }
}

// wie in lochMasse: fehlend (auch null) = Standard
const gueltigeOptionen = (o: LochOptionenNorm) => PASSUNGEN.includes(o.passung ?? "normal") && GEWINDE_ARTEN.includes(o.gewindeArt ?? "schneiden");

function zugabePruefen(z: Zugabe) {
  for (const k of ZUGABE_NAMEN)
    if (typeof z?.[k] !== "number" || !Number.isFinite(z[k])) throw new NormFehler(`Zugabe „${k}“ fehlt oder ist keine Zahl`);
  if (z.opferschicht < 0) throw new NormFehler("Die Opferschicht darf nicht negativ sein");
}

const summe = (a: number, b: number) => Math.round((a + b) * 1e6) / 1e6; // 6,5 + 0,2 bleibt 6,7

// Konkrete Lochmaße einer Größe und eines Typs, inklusive Zugaben (Tiefen wie gerechnet, ohne Schichtraster).
// Wirft NormFehler bei unbekannter Größe/Typ/Option und bei Kombinationen ohne Tabellenwert.
export function lochMasse(groesse: Groesse, typ: LochTyp, optionenRoh: LochOptionenNorm, zugabe: Zugabe): LochMasse {
  const optionen = optionenRoh ?? {}; // fehlende Optionen von außen = Standard, kein TypeError
  const z = zeileVon(groesse);
  if (!z) throw new NormFehler(`Unbekannte Größe „${String(groesse)}“ – erlaubt: ${GROESSEN.map(groesseText).join(", ")}`);
  if (!istTyp(typ)) throw new NormFehler(`Unbekannter Lochtyp „${String(typ)}“ – erlaubt: ${LOCH_TYPEN.join(", ")}`);
  const passung = optionen.passung ?? "normal";
  if (!PASSUNGEN.includes(passung)) throw new NormFehler(`Unbekannte Passung „${String(passung)}“ – erlaubt: eng, normal, lose`);
  const gewindeArt = optionen.gewindeArt ?? "schneiden";
  if (!GEWINDE_ARTEN.includes(gewindeArt)) throw new NormFehler(`Unbekannte Gewindeart „${String(gewindeArt)}“ – erlaubt: schneiden, eindrehen`);
  zugabePruefen(zugabe);
  const mitMutter = typ === "mutter" || (!!optionen.mitMutter && (KOPF_TYPEN as readonly LochTyp[]).includes(typ));
  if (!verfuegbar(groesse, typ, { gewindeArt, mutterFlach: optionen.mutterFlach, mitMutter }))
    throw new NormFehler(`${TYP_NAMEN[typ]} ${groesseText(groesse)}${typ === "gewinde" ? ` (${gewindeArt})` : ""} ist nicht in der Normtabelle`);

  const g = groesseText(groesse);
  const hinweise: string[] = [];
  let schaft: LochMasse["schaft"];
  let fase = 0;
  if (typ === "gewinde") {
    if (gewindeArt === "schneiden") schaft = { d: summe(z.kernloch!, zugabe.kernloch), norm: z.kernloch!, quelle: "ISO 2306" };
    else {
      const e = z.eindrehen!;
      schaft = { d: summe(e.d, zugabe.kernloch), norm: e.d, quelle: e.belegt ? "Startwert eindrehen (Messung)" : "Startwert eindrehen (hochgerechnet)" };
      hinweise.push(
        e.belegt
          ? `Eindrehen ${g}: Startwert aus Messungen mit 0,4-mm-Düse – bei Bedarf Kernloch-Zugabe anpassen`
          : `Eindrehen ${g}: hochgerechnet (Flanken-Ø + 0,2), nicht gemessen – bei Bedarf Kernloch-Zugabe anpassen`,
      );
    }
    fase = EINFUEHRFASE;
  } else {
    const stufe = PASSUNG_NORM[passung];
    schaft = { d: summe(z.durchgang![stufe], zugabe.loch), norm: z.durchgang![stufe], quelle: `ISO 273 ${stufe}` };
  }

  let kopf: LochMasse["kopf"];
  if (typ === "zylinderkopf" || typ === "linsenkopf") {
    const zk = z.zylinderkopf!;
    // Linsenkopf: Senkung wie beim Zylinderkopf (DIN 974-1), Tiefe k + dasselbe Tiefenspiel (kritik §2)
    const k = typ === "linsenkopf" ? z.linsenkopf!.k : zk.k;
    const tiefeNorm = Math.round((k + zk.senkT - zk.k) * 1e6) / 1e6;
    kopf = {
      form: "zylinder",
      d: summe(zk.senkD, zugabe.kopf),
      norm: zk.senkD,
      tiefe: summe(tiefeNorm, zugabe.kopfTiefe),
      tiefeNorm,
      quelle: typ === "zylinderkopf" ? "ISO 4762, Senkung DIN 974-1" : `ISO 7380-1${z.linsenkopf!.norm ? "" : " (Herstellerwert)"}, Senkung DIN 974-1`,
    };
    if (typ === "linsenkopf" && !z.linsenkopf!.norm) hinweise.push(`Linsenkopf ${g}: Herstellerwert, keine Norm (ISO 7380-1 beginnt bei M3)`);
  } else if (typ === "senkkopf") {
    const sk = z.senkkopf!;
    const d = summe(sk.senkD, zugabe.kopf);
    // Kegel 90°: Tiefe bis zum Schaft folgt aus den Durchmessern
    kopf = {
      form: "kegel", d, norm: sk.senkD, winkel: 90,
      tiefe: Math.round(((d - schaft.d) / 2) * 1e6) / 1e6,
      tiefeNorm: Math.round(((sk.senkD - schaft.norm) / 2) * 1e6) / 1e6,
      quelle: sk.din74 ? "ISO 10642, Senkung DIN 74:2003" : "ISO 10642 (Herstellerwert), Senkung = dk",
    };
    if (!sk.din74) hinweise.push(`Senkkopf ${g}: ISO 10642 nur als Herstellerwert, Senkung = Kopf-Ø (kein DIN-74-Wert)`);
  }

  let mutter: LochMasse["mutter"];
  if (mitMutter) {
    const flach = !!optionen.mutterFlach;
    const mu = flach ? { sw: z.mutterFlach!.sw, m: z.mutterFlach!.m } : z.mutter!;
    const sw = summe(mu.sw, zugabe.sechskant);
    mutter = {
      sw, norm: mu.sw, e: Math.round(((sw * 2) / Math.sqrt(3)) * 1e6) / 1e6,
      tiefe: summe(mu.m, zugabe.mutterTiefe), tiefeNorm: mu.m, flach,
      quelle: flach ? "ISO 4035" : "ISO 4032",
    };
  }

  let einsatz: LochMasse["einsatz"];
  if (typ === "einschmelz") {
    const e = z.einschmelz!;
    einsatz = {
      d: summe(e.d, zugabe.einschmelz), norm: e.d, tiefe: summe(e.l, EINSATZ_ZUSCHLAG), laenge: e.l, aussenD: e.d1, wandMin: e.wand,
      quelle: e.quelle,
    };
    fase = EINFUEHRFASE;
    hinweise.push(`Einsatz ${g}: Wand ringsum mindestens ${zahl(e.wand)} mm (ruthex)`);
  }

  for (const [name, d] of [[typ === "gewinde" ? "Kernloch" : "Bohrung", schaft.d], ["Einsatz", einsatz?.d]] as const)
    if (d !== undefined && !(d > 0)) throw new NormFehler(`${name} ${g}: Durchmesser ${zahl(d)} mm – Zugabe zu stark negativ`);
  if (kopf && !(kopf.d > schaft.d)) throw new NormFehler(`Senkung ${g} ist nicht größer als die Bohrung – Zugaben prüfen`);
  if (mutter && !(mutter.sw > schaft.d)) throw new NormFehler(`Mutterfalle ${g} ist nicht größer als die Bohrung – Zugaben prüfen`);
  if ((kopf && kopf.tiefe <= 0) || (mutter && mutter.tiefe <= 0)) throw new NormFehler(`Taschentiefe ${g} ≤ 0 – Zugaben prüfen`);

  return {
    groesse, typ,
    passung: typ === "gewinde" ? null : passung,
    gewindeArt: typ === "gewinde" ? gewindeArt : null,
    opferschicht: zugabe.opferschicht, schaft, kopf, mutter, einsatz, fase, hinweise,
  };
}

// ── Anzeige ────────────────────────────────────────────────────────────────
// Eine Zeile für die Befehlsleiste, z. B. „Ø3,6 · Senkung Ø6,7×3,4“
export function massText(m: LochMasse): string {
  const teile: string[] = [];
  if (m.einsatz) teile.push(`Einsatz Ø${zahl(m.einsatz.d)}×${zahl(m.einsatz.tiefe)}`);
  if (m.typ === "gewinde") teile.push(`${m.gewindeArt === "eindrehen" ? "Eindrehen" : "Kernloch"} Ø${zahl(m.schaft.d)}`);
  else teile.push(`Ø${zahl(m.schaft.d)}`);
  if (m.kopf?.form === "zylinder") teile.push(`Senkung Ø${zahl(m.kopf.d)}×${zahl(m.kopf.tiefe)}`);
  if (m.kopf?.form === "kegel") teile.push(`Kegelsenkung Ø${zahl(m.kopf.d)}×90°`);
  if (m.mutter) teile.push(`${m.mutter.flach ? "flache Mutter" : "Mutter"} SW${zahl(m.mutter.sw)}×${zahl(m.mutter.tiefe)}`);
  return teile.join(" · ");
}

// Zeilen für die rechte Spalte (Anforderung.info): fertiges Maß, dahinter Norm und Zugabe
// („Ø3,6 (ISO 273 mittel 3,4 + 0,2)“)
export function massInfo(m: LochMasse): { name: string; wert: string }[] {
  const plus = (d: number, norm: number) => (Math.abs(d - norm) < 1e-9 ? "" : ` ${d > norm ? "+" : "−"} ${zahl(Math.abs(d - norm))}`);
  const info: { name: string; wert: string }[] = [];
  if (m.einsatz)
    info.push({ name: "Einsatz", wert: `Ø${zahl(m.einsatz.d)} × ${zahl(m.einsatz.tiefe)} tief (${m.einsatz.quelle}, Loch ${zahl(m.einsatz.norm)}${plus(m.einsatz.d, m.einsatz.norm)})` });
  const name = m.typ !== "gewinde" ? "Bohrung" : m.gewindeArt === "eindrehen" ? "Eindrehloch" : "Kernloch";
  info.push({ name, wert: `Ø${zahl(m.schaft.d)} (${m.schaft.quelle} ${zahl(m.schaft.norm)}${plus(m.schaft.d, m.schaft.norm)})` });
  if (m.kopf?.form === "zylinder")
    info.push({ name: "Senkung", wert: `Ø${zahl(m.kopf.d)} × ${zahl(m.kopf.tiefe)} tief (${m.kopf.quelle} ${zahl(m.kopf.norm)} × ${zahl(m.kopf.tiefeNorm)}${plus(m.kopf.d, m.kopf.norm)})` });
  if (m.kopf?.form === "kegel")
    info.push({ name: "Kegelsenkung", wert: `Ø${zahl(m.kopf.d)} × 90° (${m.kopf.quelle} ${zahl(m.kopf.norm)}${plus(m.kopf.d, m.kopf.norm)})` });
  if (m.mutter)
    info.push({ name: "Mutter", wert: `SW ${zahl(m.mutter.sw)} × ${zahl(m.mutter.tiefe)} tief (${m.mutter.quelle} SW ${zahl(m.mutter.norm)} × ${zahl(m.mutter.tiefeNorm)}${plus(m.mutter.sw, m.mutter.norm)})` });
  for (const h of m.hinweise) info.push({ name: "Hinweis", wert: h });
  return info;
}
