// F03 Drehknopf-Fabrik – Parameter, Plan-Anbindung und Fragen des Erzeugers „drehknopf“ (G1; entwurf/funktionen/F03
// Endfassung §2–§3, Plan „Ideen 1–10“ §4.4 W3-6). Rein, ohne Kern und ohne Zustand.
//
// - Die Schürze folgt dem Ø, wenn sie sonst kleiner als Ø + 1 würde (behält ihren Überstand; durchmesserAngewandt).
// - Vorlage und Welle setzen beim WECHSEL ihre Werte (Ø, H, Schürze, Rippen, Welle bzw. freie Wellenlänge und
//   Zeigerwinkel): das Schema merkt sich in vorlageAngewandt/welleAngewandt, was zuletzt eingesetzt wurde (preprocess
//   wie beim Gehäuse). Getippte Werte bleiben, bis wieder eine andere Vorlage gewählt wird.
// - v2 (F13 D2, druckerfrei): Basis = Zugabe (Parameter, Startwert 0,2) + Sitz der Welle; Rillentiefe 0,5,
//   Zeigerbreite 0,9 und Kerbentiefe 0,8 sind Parameter mit Startwert; Höhen gelten wie eingegeben (kein Raster),
//   Messungen und „Wellenprobe“ entfallen. v1-Knöpfe migrieren beim Laden (drehknopfMigrieren).

import { z } from "zod";
import type { Feld, InfoZeile, WahlGruppe, WahlOption } from "../../befehle/rahmen.ts";
import { ABSCHNITT_PASSUNG, spielFeld, zugabeFeld } from "../../befehle/zugaben.ts";
import { altRasterOderStandard, altSchichtGrenze, altZugabe, type AltRaster, type MigrationsKontext, uebernommenJson, uebernommenListe } from "../../daten/migration.ts";
import { STARTWERTE } from "../../daten/startwerte.ts";
import { KNOPF_TASCHEN, KNOPF_VORLAGEN, type KnopfVorlageId, WELLEN, type WellenId } from "../../daten/wellen.ts";
import { knopfPlan, type KnopfParameter, type KnopfPlan, knopfVorgaben, MIN_WAND, PASSUNG_STUFE, textZahl } from "../../werkzeuge/knopfplan.ts";
import type { Fragen, Parameter, PlanErgebnis } from "../typen.ts";

export const DREHKNOPF_VERSION = 2;

export const VORLAGEN = ["s", "m", "l", "pedal", "frei"] as const;
export const VORLAGE_NAMEN: Readonly<Record<(typeof VORLAGEN)[number], string>> = { s: "Eurorack S", m: "Eurorack M", l: "Eurorack L", pedal: "Pedal", frei: "frei" };
export const WELLEN_IDS = ["d6", "t18", "t24", "gemessen"] as const satisfies readonly WellenId[];

// ── Schema Drehknopf ─────────────────────────────────────────────────────────────────────────────────────────
const zahl = z.number().finite();
const ganz = z.number().int();
const KnopfObjekt = z.object({
  vorlage: z.enum(VORLAGEN), vorlageAngewandt: z.enum(VORLAGEN),
  durchmesser: zahl, durchmesserAngewandt: zahl, hoehe: zahl,
  oben: z.enum(["flach", "fase", "rund"]), obenMass: zahl,
  schuerze: z.enum(["keine", "fase"]), schuerzeDurchmesser: zahl, schuerzeHoehe: zahl,
  welle: z.enum(WELLEN_IDS), welleAngewandt: z.enum(WELLEN_IDS),
  wellenDurchmesser: zahl, dFlaeche: zahl, dLaenge: zahl, wellenFase: zahl, welleFrei: zahl, abstand: zahl,
  tasche: z.enum(["keine", "rogan", "m7", "frei"]), taschenDurchmesser: zahl, taschenTiefe: zahl,
  passung: zahl, zugabe: zahl,
  griff: z.enum(["glatt", "rippen"]), rillenTiefe: zahl, rippen: ganz,
  zeiger: z.enum(["oben", "schuerze", "keiner"]), zeigerwinkel: zahl, zeigerBreite: zahl, kerbenTiefe: zahl,
  lage: z.enum(["auto", "fuss", "kopf"]),
  anzahl: ganz, serienAbstand: zahl,
  uebernommen: z.string().max(500).default(""), // „aus 0.8 übernommen“ (Migration, daten/migration.ts)
}).strict();

// Wechsel von Vorlage bzw. Welle: deren Werte einsetzen (nur beim Wechsel – vorlageAngewandt/welleAngewandt)
function wechselAnwenden(roh: unknown): unknown {
  if (typeof roh !== "object" || roh === null || Array.isArray(roh)) return roh;
  const p: Record<string, unknown> = { ...roh };
  if (typeof p.vorlage === "string" && p.vorlage !== p.vorlageAngewandt) {
    if (Object.hasOwn(KNOPF_VORLAGEN, p.vorlage)) {
      const v = KNOPF_VORLAGEN[p.vorlage as KnopfVorlageId];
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
    const w = WELLEN[p.welle as WellenId];
    // „gemessen“ übernimmt die Maße der bisherigen Welle als Startwerte zum Überschreiben
    if (p.welle !== "gemessen") Object.assign(p, { wellenDurchmesser: w.durchmesser, dFlaeche: w.flaeche, dLaenge: w.dLaenge, wellenFase: w.fase });
    Object.assign(p, { welleFrei: w.frei, zeigerwinkel: w.zeigerwinkel, welleAngewandt: p.welle });
  }
  return p;
}
export const DrehknopfSchema = z.preprocess(wechselAnwenden, KnopfObjekt);
export type DrehknopfParameter = z.output<typeof KnopfObjekt>;

export function drehknopfVorgaben(): DrehknopfParameter {
  const v = knopfVorgaben("m");
  return { ...v, vorlageAngewandt: "m", durchmesserAngewandt: v.durchmesser, welleAngewandt: v.welle, uebernommen: "" };
}

// Parameter des Erzeugers → Planer-Eingabe (Vorlage „frei“ plant mit den Werten selbst)
export function knopfEingabe(p: DrehknopfParameter): Partial<KnopfParameter> {
  const { vorlageAngewandt: _v, durchmesserAngewandt: _d, welleAngewandt: _w, uebernommen: _u, ...rest } = p;
  void _v;
  void _d;
  void _w;
  void _u;
  return { ...rest, vorlage: p.vorlage === "frei" ? "m" : p.vorlage };
}

const LAGE_TEXT = { fuss: "Fuß unten", kopf: "Kopf unten" } as const;
const mm = textZahl;

const UEBERNOMMEN_NAMEN: Readonly<Record<string, string>> = { hoehe: "Höhe", kerbenTiefe: "Kerbentiefe", abstand: "Abstand zur Buchse", zugabe: "Zugabe" };
export function knopfInfo(q: KnopfPlan, p?: Pick<DrehknopfParameter, "uebernommen"> & Record<string, unknown>): InfoZeile[] {
  const z: InfoZeile[] = q.info.map((i) => ({ wert: `${i.text} (${i.quelle})` }));
  z.unshift({ name: "Drucklage", wert: `${LAGE_TEXT[q.lage]}${q.parameter.lage === "auto" ? " (auto)" : ""}` });
  z.unshift({ name: "Passung", wert: `Loch Ø${mm(q.lochDurchmesser)} = Welle ${mm(q.lochDurchmesser - q.basis - q.parameter.passung)} + ${q.basisQuelle}${q.parameter.passung ? ` ${q.parameter.passung > 0 ? "+" : "−"} ${mm(Math.abs(q.parameter.passung))}` : ""}` });
  const alt = p ? uebernommenListe(p.uebernommen, p) : [];
  if (alt.length) z.push({ name: "aus 0.8 übernommen", wert: alt.map(([k, v]) => `${UEBERNOMMEN_NAMEN[k] ?? k} ${mm(v)}`).join(" · ") });
  if (q.parameter.anzahl > 1) z.push({ name: "Serie", wert: `${q.parameter.anzahl} Knöpfe, Raster ${mm(2 * (q.parameter.schuerze === "fase" ? q.parameter.schuerzeDurchmesser / 2 : q.parameter.durchmesser / 2) + q.parameter.serienAbstand)} mm` });
  for (const w of q.warnungen) z.push({ name: "Hinweis", wert: w.text });
  return z;
}

export function drehknopfPlanen(p: DrehknopfParameter): PlanErgebnis<KnopfPlan> {
  const q = knopfPlan(knopfEingabe(p));
  if (!q.gueltig) return { ok: false, fehler: q.fehler.map((f) => f.text).join(" · "), feld: q.fehler[0]?.feld };
  return { ok: true, plan: q, info: knopfInfo(q, p), hinweise: q.warnungen.map((w) => w.text) };
}

// ── Fragen Drehknopf (F03 §2: eine Hauptfrage in Schleife, Abschnitte Form · Welle · Griff · Zeiger · Serie) ────
const FORM = "Form", WELLE = "Welle", GRIFF = "Griff", ZEIGER = "Zeiger", SERIE = "Serie", DRUCK = "Lage";
const seite = (abschnitt: string, f: Feld): Feld => ({ ort: "seite", abschnitt, einheit: "mm", ...f });

// Gesperrte Vorlagen nennen ihren Grund (F03 §2 „Ø10 zu klein (min 10,65)“)
function vorlagenOptionen(p: DrehknopfParameter): WahlOption[] {
  return VORLAGEN.map((v) => {
    const o: WahlOption = { wert: v, name: VORLAGE_NAMEN[v] };
    if (v === "frei") return { ...o, hinweis: "Werte bleiben, wie getippt" };
    const k = KNOPF_VORLAGEN[v];
    const hinweis = `Ø${mm(k.durchmesser)} × ${mm(k.hoehe)}${k.schuerzeDurchmesser ? `, Schürze Ø${mm(k.schuerzeDurchmesser)}` : ""}, ${k.rippen} Rippen, ${WELLEN[k.welle].name}`;
    const r = DrehknopfSchema.safeParse({ ...p, vorlage: v });
    const q = r.success ? drehknopfPlanen(r.data) : null;
    return q && !q.ok ? { ...o, gesperrt: true, hinweis: q.fehler } : { ...o, hinweis };
  });
}

export function drehknopfFragen(p: DrehknopfParameter): Fragen {
  const q = drehknopfPlanen(p);
  const plan = q.ok ? q.plan : null;
  const schritt = PASSUNG_STUFE;
  const felder: Feld[] = [
    { id: "durchmesser", name: "Ø", einheit: "mm", min: 2, max: 80 },
    { id: "hoehe", name: "Höhe", einheit: "mm", min: 5, max: 60 },
  ];
  if (p.oben !== "flach") felder.push(seite(FORM, { id: "obenMass", name: p.oben === "rund" ? "Rundung oben" : "Fase oben", min: 0.3, max: p.oben === "rund" ? p.durchmesser / 4 : 3, schritt: 0.05 }));
  if (p.schuerze === "fase") felder.push(seite(FORM, { id: "schuerzeDurchmesser", name: "Schürze Ø", min: p.durchmesser + 1, max: p.durchmesser + 30, schritt: 0.5 }), seite(FORM, { id: "schuerzeHoehe", name: "Schürze Höhe", min: 0.5, max: 10, schritt: 0.1 }));
  felder.push(
    { ...spielFeld("passung", "Passung ± (Ø)", 0, -0.5, 0.5), startwert: 0 },
    { ...zugabeFeld("loch", p.zugabe), id: "zugabe", name: "Loch (Ø, Basis = Zugabe + Sitz)" },
    seite(WELLE, { id: "welleFrei", name: "Freie Wellenlänge", min: 3, max: 40, schritt: 0.5 }),
    seite(WELLE, { id: "abstand", name: "Abstand zur Buchse", min: 0, max: 5, schritt: 0.1 }),
  );
  if (p.tasche === "frei") felder.push(seite(WELLE, { id: "taschenDurchmesser", name: "Tasche Ø", min: 0.1, max: 80, schritt: 0.1 }), seite(WELLE, { id: "taschenTiefe", name: "Tasche Tiefe", min: 0.1, max: 60, schritt: 0.1 }));
  if (p.welle === "gemessen") {
    felder.push(
      seite(WELLE, { id: "wellenDurchmesser", name: "Wellen-Ø", min: 2, max: 12.7, schritt: 0.01 }),
      seite(WELLE, { id: "dFlaeche", name: "D-Fläche", min: p.wellenDurchmesser / 2, max: p.wellenDurchmesser, schritt: 0.01 }),
      seite(WELLE, { id: "dLaenge", name: "D-Länge", min: 1, max: 60, schritt: 0.5 }),
      seite(WELLE, { id: "wellenFase", name: "Fase am Wellenende", min: 0, max: 1, schritt: 0.1 }),
    );
  }
  if (p.griff === "rippen") felder.push(seite(GRIFF, { id: "rippen", name: "Anzahl", einheit: "×", min: 3, max: plan?.nMax || 1000, schritt: 1 }), seite(GRIFF, { id: "rillenTiefe", name: "Rillentiefe", min: plan?.tMin ?? 0, max: Math.max(plan?.tMin ?? 0, plan?.tMax ?? 2), schritt: 0.025, startwert: STARTWERTE.linie.rille }));
  if (p.zeiger !== "keiner") felder.push(seite(ZEIGER, { id: "zeigerwinkel", name: "Winkel zur Fläche", einheit: "°", min: -180, max: 270, schritt: 90 }), seite(ZEIGER, { id: "zeigerBreite", name: "Breite", min: MIN_WAND, max: 5, schritt: 0.1, startwert: STARTWERTE.linie.zeigerBreite }));
  if (p.zeiger === "oben") felder.push(seite(ZEIGER, { id: "kerbenTiefe", name: "Kerbentiefe", min: 0.2, max: 5, schritt: 0.1, startwert: STARTWERTE.hoehe.knopfKerbe }));
  felder.push(
    seite(SERIE, { id: "anzahl", name: "Anzahl", einheit: "×", min: 1, max: 48, schritt: 1 }),
    seite(SERIE, { id: "serienAbstand", name: "Abstand", min: 3, max: 20, schritt: 0.5 }),
  );
  const rippenGesperrt = plan ? plan.tMax < plan.tMin - 1e-9 : false;
  const gruppen: WahlGruppe[] = [
    { id: "vorlage", name: "Vorlage", taste: "v", kompakt: true, optionen: vorlagenOptionen(p) },
    { id: "welle", name: "Welle", taste: "w", kompakt: true, optionen: WELLEN_IDS.map((w) => ({ wert: w, name: WELLEN[w].name, hinweis: WELLEN[w].unsicher })) },
    { id: "griff", name: "Griff", taste: "g", optionen: [{ wert: "glatt", name: "glatt" }, { wert: "rippen", name: "Rippen", ...(rippenGesperrt && { gesperrt: true, hinweis: "t_max < t_min – Ø zu klein für Rillen" }) }] },
    {
      id: "zeiger", name: "Zeiger", taste: "m",
      optionen: [{ wert: "oben", name: "Kerbe oben" }, { wert: "schuerze", name: "Schürzenlinie", ...(p.schuerze !== "fase" && { gesperrt: true, hinweis: "nur mit Schürze" }) }, { wert: "keiner", name: "keiner" }],
    },
    { id: "oben", name: "Oben", taste: "o", ort: "seite", abschnitt: FORM, optionen: [{ wert: "flach", name: "flach" }, { wert: "fase", name: "Fase" }, { wert: "rund", name: "rund", hinweis: "Fuß unten druckbar (auto)" }] },
    { id: "schuerze", name: "Schürze", taste: "s", ort: "seite", abschnitt: FORM, optionen: [{ wert: "keine", name: "keine" }, { wert: "fase", name: "Fase 45°" }] },
    {
      id: "tasche", name: "Tasche", taste: "n", ort: "seite", abschnitt: WELLE,
      optionen: [{ wert: "keine", name: "keine" }, { wert: "rogan", name: "wie Rogan", hinweis: "Ø10,4 × 2,3" }, { wert: "m7", name: "M7 ganz", hinweis: "Ø12,5 × 2,5 (Mutter + Scheibe)" }, { wert: "frei", name: "frei" }],
    },
    {
      id: "passung", name: "Passung", taste: "p", ort: "seite", abschnitt: ABSCHNITT_PASSUNG,
      optionen: [
        { wert: String(-schritt), name: "fester", hinweis: `−${mm(schritt)} mm auf den Ø` },
        { wert: "0", name: "Sitz", hinweis: "Basis = Zugabe + Sitz der Welle" },
        { wert: String(schritt), name: "lockerer", hinweis: `+${mm(schritt)} mm auf den Ø` },
      ],
    },
    { id: "lage", name: "Lage", taste: "l", ort: "seite", abschnitt: DRUCK, optionen: [{ wert: "auto", name: "auto" }, { wert: "fuss", name: "Fuß unten" }, { wert: "kopf", name: "Kopf unten", ...(p.oben === "rund" && { hinweis: "Rundung am Boden – Überhang" }) }] },
  ];
  return { hinweis: "Drehknopf: Ø und Höhe tippen, Optionen wählen – Enter fertig", felder, gruppen };
}

// ── Migration v1 → v2 (F13 §D2) ──────────────────────────────────────────────────────────────────────────────
// zugabe ← zugabe.bohrung „wie gebaut“ (Druckzugaben aus → 0); eine eingemessene Basis der Welle ergibt die Zugabe
// (Basis − Sitz). Raster an: Höhe ← gerasterte Höhe (nächste Schichtgrenze), Kerbentiefe ← die alte Kerbe; Kopf unten
// mit Raster: Abstand zur Buchse so, dass die alte Bohrtiefe bleibt. Ohne Raster: Kerbe = n Schichten. Der Rest
// (Deckel-Mindestdicke 4 Schichten) prüft nur – Abweichungen ≤ 1 Schicht nennt die Info „aus 0.8 übernommen“.
export function drehknopfMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const zahl = (x: unknown, sonst: number) => (typeof x === "number" && Number.isFinite(x) ? x : sonst);
  const { messungen: messText, raster: rasterAn, ...rest } = alt;
  const welle = (typeof alt.welle === "string" && Object.hasOwn(WELLEN, alt.welle) ? alt.welle : "d6") as WellenId;
  let zugabe = altZugabe(k, "bohrung", STARTWERTE.zugabe.loch);
  // eingemessene Basis „wie gebaut“ (Liste {werte: {"drucker|material|welle:id": {wert}}})
  try {
    const m = typeof messText === "string" ? (JSON.parse(messText) as { werte?: Record<string, { wert?: unknown }> }).werte : undefined;
    const e = m && k?.profil ? m[`${k.profil.drucker}|${k.profil.material}|welle:${welle}`] : undefined;
    if (e && typeof e.wert === "number" && Number.isFinite(e.wert)) zugabe = Math.round((e.wert - WELLEN[welle].sitz) * 1e9) / 1e9;
  } catch {
    /* ungültige Messliste: Profilzugabe */
  }
  const neu: Parameter = { ...rest, zugabe, kerbenTiefe: STARTWERTE.hoehe.knopfKerbe, uebernommen: "" };
  const r: AltRaster | null = altRasterOderStandard(k);
  if (!r) return neu;
  const frei: Record<string, number> = {};
  const lage = alt.lage === "fuss" || alt.lage === "kopf" ? alt.lage : alt.oben === "rund" ? "fuss" : "kopf";
  const schichten = Math.max(2, Math.ceil(0.7 / r.schicht - 1e-9));
  const naechste = (z: number) => {
    const u = altSchichtGrenze(z, r, "unten"), o = altSchichtGrenze(z, r, "oben");
    return z - u <= o - z ? u : o;
  };
  const h0 = zahl(alt.hoehe, 16);
  const H = rasterAn === false ? h0 : naechste(h0);
  if (Math.abs(H - h0) > 1e-9) neu.hoehe = frei.hoehe = H;
  // alte Kerbe (werkzeuge/druckregeln.ts kerbenTiefe)
  const kerbe = rasterAn === false ? Math.round(schichten * r.schicht * 1e9) / 1e9
    : lage === "fuss" ? Math.round((H - altSchichtGrenze(Math.max(0, H - schichten * r.schicht), r, "unten")) * 1e9) / 1e9
    : altSchichtGrenze(r.erste + (schichten - 1) * r.schicht, r, "oben");
  neu.kerbenTiefe = kerbe;
  if (Math.abs(kerbe - STARTWERTE.hoehe.knopfKerbe) > 1e-9) frei.kerbenTiefe = kerbe;
  // Kopf unten mit Raster: Bohrtiefe T auf das Raster der Oberseite (T = H − Grenze oberhalb von H − T)
  if (rasterAn !== false && lage === "kopf") {
    const tasche = alt.tasche === "frei" ? zahl(alt.taschenTiefe, 0) : alt.tasche === "rogan" || alt.tasche === "m7" ? KNOPF_TASCHEN[alt.tasche].tiefe : 0;
    const T = zahl(alt.welleFrei, 10) - zahl(alt.abstand, 1) + tasche;
    if (H >= T) {
      const Tr = Math.round((H - altSchichtGrenze(H - T, r, "oben")) * 1e9) / 1e9;
      if (Math.abs(Tr - T) > 1e-9) neu.abstand = frei.abstand = Math.round((zahl(alt.welleFrei, 10) + tasche - Tr) * 1e9) / 1e9;
    }
  }
  if (Math.abs(zugabe - STARTWERTE.zugabe.loch) > 1e-9) frei.zugabe = zugabe;
  neu.uebernommen = uebernommenJson(frei);
  return neu;
}
