// Befehl „relief.bild“ (v1): Bild laden – Dateidialog mit
// Endungen (startet sofort, wenn der Nutzer den Befehl öffnet), Pfad im Feld, Fern-Pfad oder eingebautes Testbild –, Regler im
// Panel (Felder des Rahmens, ReglerPanel), eigene 3D-Vorschau (ReliefVorschau.tsx über reliefVorschau, rechnet nach
// Regler-Ruhe), Enter schreibt 3MF und STL in Drucklage (ohne Ereignis in der Datei – die Wechselhöhe steht als
// Hinweis „Farbwechsel bei Z … – im Slicer setzen“): neben das Projekt, ungespeichert per Dialog; ferngesteuert ohne
// Dialog neben das Bild.
// Noch KEIN Szene-Objekt und keine Kern-Aufrufe.
// Physik, Reihenfolge und Werte: Kopf von stand.ts.

import { projektPfad } from "../app/projekt.ts";
import { Abbruch, type Antwort, type Feld, type FeldWert, type InfoZeile, type Kontext, meldung, type WahlGruppe, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, befehlAnmelden, skriptSetzen } from "../befehle/register.ts";
import { type GewaehlteDatei, plattform } from "../plattform.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { dateiBasis, ordnerVon, reliefDateien } from "./ausgabe.ts";
import { bildDekodieren, testbild } from "./bild.ts";
import { planen, type ReliefPlan, wechselHinweis } from "./plan.ts";
import { RELIEF_SKRIPT } from "./skript.ts";
import {
  BILD_ENDUNGEN,
  type Graubild,
  GRENZEN,
  RELIEF_ID,
  reliefEintrag,
  type ReliefParameter,
  reliefVorschau,
  type TestbildId,
  TESTBILDER,
  VARIANTEN,
  type VarianteId,
  varianteVon,
  type VarianteWerte,
  VORGABE,
  type ZahlFeld,
} from "./stand.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Test-Haken (wie passprobeHaken): ersetzen Dialog, Lesen, Dekodieren und Schreiben – Node-Tests haben kein Fenster.
// speichern: wie plattform.speichern; Rückgabe Pfad, "" = heruntergeladen (Browser), null = abgebrochen.
export const reliefHaken: {
  waehlen?: (endungen: readonly string[]) => Promise<GewaehlteDatei | null>;
  lesen?: (pfad: string, endungen: readonly string[]) => Promise<GewaehlteDatei>;
  dekodieren?: (d: GewaehlteDatei) => Promise<Graubild>;
  speichern?: (vorschlag: string, daten: Uint8Array, pfad: string | null) => Promise<string | null>;
} = {};

const ohneFenster = () => typeof window === "undefined" || typeof document === "undefined";
async function waehlen(endungen: readonly string[]): Promise<GewaehlteDatei | null> {
  if (reliefHaken.waehlen) return reliefHaken.waehlen(endungen);
  if (ohneFenster()) throw new Error(tr("Ohne Oberfläche gibt es keinen Dateidialog"));
  return plattform.dateiMitEndungenWaehlen(endungen, tr("Bild für das Relief wählen"));
}
async function lesen(pfad: string, endungen: readonly string[]): Promise<GewaehlteDatei> {
  if (reliefHaken.lesen) return reliefHaken.lesen(pfad, endungen);
  if (ohneFenster()) throw new Error(tr("Ohne Oberfläche lassen sich keine Dateien lesen"));
  return plattform.dateiLesen(pfad, endungen);
}
const dekodieren = (d: GewaehlteDatei): Promise<Graubild> => (reliefHaken.dekodieren ? reliefHaken.dekodieren(d) : bildDekodieren(d.daten, d.name, d.pfad || undefined));
function speicherer(): ((vorschlag: string, daten: Uint8Array, pfad: string | null) => Promise<string | null>) | null {
  if (reliefHaken.speichern) return reliefHaken.speichern;
  if (ohneFenster()) return null;
  return async (vorschlag, daten, pfad) => {
    const r = await plattform.speichern(vorschlag, daten, pfad);
    return plattform.istDesktop ? r : (r ?? "");
  };
}

// „Error invoking remote method 'datei-lesen': FernFehler: Datei … existiert nicht“ → „Datei … existiert nicht“
const fehlerText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*':\s*/, "").replace(/^\w*(Error|Fehler):\s*/, "");
const istAbbruch = (e: unknown, k: Kontext) => e instanceof Abbruch || k.signal.aborted;

// ── Gemerkte Werte (vorgaben) und Varianten ────────────────────────────────────────────────────────────────

const klemmen = (v: number, [a, b]: readonly [number, number]) => Math.min(b, Math.max(a, v));
// Je Variante die zuletzt benutzten Basis/Relief/Rahmen-Werte dieser Sitzung (die aktive merkt sich vorgabenMerken)
const varianten = new Map<VarianteId, VarianteWerte>();

function startParameter(): ReliefParameter {
  const g = vorgabenLesen(RELIEF_ID);
  const p: ReliefParameter = { ...VORGABE };
  const text = <T extends string>(k: string, erlaubt: readonly T[]): T | undefined => (typeof g[k] === "string" && (erlaubt as readonly string[]).includes(g[k] as string) ? (g[k] as T) : undefined);
  p.modus = text("modus", ["sw", "lithophan"] as const) ?? p.modus;
  p.reihenfolge = text("reihenfolge", ["dunkel-unten", "hell-unten"] as const) ?? p.reihenfolge;
  Object.assign(p, varianten.get(varianteVon(p)) ?? VARIANTEN[varianteVon(p)]);
  for (const k of Object.keys(GRENZEN) as ZahlFeld[]) {
    const v = g[k];
    if (typeof v === "number" && Number.isFinite(v)) (p as unknown as Record<string, number>)[k] = klemmen(v, GRENZEN[k]);
  }
  if (typeof g.invertieren === "boolean") p.invertieren = g.invertieren;
  if (typeof g.rahmen === "boolean") p.rahmen = g.rahmen;
  // 0 = „folgt der Basis“ bzw. „volle Höhe“
  p.wechsel = p.wechsel !== null && p.wechsel > 0 ? p.wechsel : null;
  p.rahmenHoehe = p.rahmenHoehe !== null && p.rahmenHoehe > 0 ? p.rahmenHoehe : null;
  return p;
}

function merken(p: ReliefParameter) {
  varianten.set(varianteVon(p), { basis: p.basis, relief: p.relief, rahmen: p.rahmen });
  const { wechsel, rahmenHoehe, ...rest } = p;
  vorgabenMerken(RELIEF_ID, { ...rest, wechsel: wechsel ?? 0, rahmenHoehe: rahmenHoehe ?? 0 });
}

// Modus bzw. Reihenfolge umschalten: die Werte der alten Variante bleiben gemerkt, die neue bringt ihre eigenen
function varianteWechseln(p: ReliefParameter, aenderung: Partial<Pick<ReliefParameter, "modus" | "reihenfolge">>): ReliefParameter {
  varianten.set(varianteVon(p), { basis: p.basis, relief: p.relief, rahmen: p.rahmen });
  const neu = { ...p, ...aenderung };
  return { ...neu, ...(varianten.get(varianteVon(neu)) ?? VARIANTEN[varianteVon(neu)]) };
}

// ── Anzeige ────────────────────────────────────────────────────────────────────────────────────────────────

const zahl = (v: number, s = 2) => v.toLocaleString(gebiet(), { maximumFractionDigits: s });
const rund = (v: number) => Math.round(v * 1000) / 1000;
const FILAMENT = { "dunkel-unten": ["dunkel", "hell"], "hell-unten": ["hell", "dunkel"] } as const;

function felder(p: ReliefParameter, bild: Graubild | null, plan: ReliefPlan | null): Feld[] {
  const sw = p.modus === "sw", dunkelUnten = p.reihenfolge === "dunkel-unten";
  const zahlFeld = (id: ZahlFeld, name: string, wert: number, abschnitt: string, o: Partial<Feld> = {}): Feld => ({ id, name, art: "zahl", ort: "seite", abschnitt, wert: rund(wert), min: GRENZEN[id][0], max: GRENZEN[id][1], ...o });
  const regler = (id: ZahlFeld, name: string, wert: number, schritt: number, o: Partial<Feld> = {}): Feld => ({ id, name, art: "regler", ort: "seite", abschnitt: tr("Bild"), wert, min: GRENZEN[id][0], max: GRENZEN[id][1], schritt, ...o });
  const f: Feld[] = [
    {
      id: "bild", name: tr("Bild"), art: "datei", ort: "seite", abschnitt: tr("Bild"), text: bild?.pfad ?? "", endungen: [...BILD_ENDUNGEN],
      platzhalter: bild && !bild.pfad ? bild.name : tr("Pfad – oder „Bild wählen …“ (B)"),
    },
    regler("helligkeit", tr("Helligkeit"), p.helligkeit, 0.05),
    regler("kontrast", tr("Kontrast"), p.kontrast, 0.05),
    regler("gamma", tr("Gamma"), p.gamma, 0.05),
    { id: "invertieren", name: tr("Invertieren"), art: "schalter", ort: "seite", abschnitt: tr("Bild"), an: p.invertieren },
    regler("glaetten", tr("Glätten"), p.glaetten, 0.05, { einheit: "mm" }),
    zahlFeld("breite", tr("Breite"), p.breite, tr("Maße"), { einheit: "mm", schritt: 1 }),
  ];
  if (bild && plan) {
    const a = bild.hoehe / bild.breite;
    f.push({ id: "hoehe", name: tr("Höhe"), art: "zahl", ort: "seite", abschnitt: tr("Maße"), einheit: "mm", wert: rund(plan.hoehe), min: rund(GRENZEN.breite[0] * a), max: rund(GRENZEN.breite[1] * a), schritt: 1 });
  }
  f.push(zahlFeld("basis", sw ? tr`Basis (${FILAMENT[p.reihenfolge][0]})` : tr("Mindestdicke"), p.basis, tr("Maße"), { einheit: "mm", schritt: 0.05 }));
  f.push(zahlFeld("relief", sw ? tr`Relief (${FILAMENT[p.reihenfolge][1]})` : tr("Reliefhöhe"), p.relief, tr("Maße"), { einheit: "mm", schritt: 0.05 }));
  if (sw) {
    f.push(zahlFeld("wechsel", tr("Wechselhöhe"), p.wechsel ?? p.basis, tr("Maße"), { einheit: "mm", schritt: 0.05, leer: 0, platzhalter: tr("folgt der Basis") }));
  }
  f.push({ id: "rahmen", name: tr("Rahmen"), art: "schalter", ort: "seite", abschnitt: tr("Maße"), an: p.rahmen });
  if (p.rahmen) {
    f.push(zahlFeld("rahmenBreite", tr("Rahmenbreite"), p.rahmenBreite, tr("Maße"), { einheit: "mm", schritt: 0.5 }));
    f.push(zahlFeld("rahmenHoehe", tr("Rahmenhöhe"), p.rahmenHoehe ?? p.basis + p.relief, tr("Maße"), { einheit: "mm", schritt: 0.05, leer: 0, platzhalter: tr("volle Höhe") }));
  }
  if (sw) f.push(dunkelUnten ? zahlFeld("tdHell", tr("TD hell"), p.tdHell, tr("Filament"), { einheit: "mm", schritt: 0.1 }) : zahlFeld("tdDunkel", tr("TD dunkel"), p.tdDunkel, tr("Filament"), { einheit: "mm", schritt: 0.1 }));
  f.push({ id: "pxProMm", name: tr("Pixel je mm"), art: "regler", ort: "seite", abschnitt: tr("Auflösung"), wert: p.pxProMm, min: GRENZEN.pxProMm[0], max: GRENZEN.pxProMm[1], schritt: 0.5 });
  f.push(zahlFeld("budget", tr("Dreiecke max."), p.budget, tr("Auflösung"), { schritt: 50_000 }));
  return f;
}

const option = (wert: string, name: string, an: boolean, hinweis?: string): WahlOption => ({ wert, name, ...(an && { an: true }), ...(hinweis && { hinweis }) });
const TESTBILD_NAMEN: Readonly<Record<TestbildId, string>> = { graukeil: tr("Graukeil"), verlauf: tr("Verlauf"), schachbrett: tr("Schachbrett") };

function gruppen(p: ReliefParameter, quelle: "datei" | TestbildId): WahlGruppe[] {
  const g: WahlGruppe[] = [
    {
      id: "modus", name: tr("Modus"), taste: "m", ort: "seite",
      optionen: [
        option("sw", tr("Schwarz-Weiß (1 Wechsel)"), p.modus === "sw", tr("HueForge-artig: dunkel unten, ein Farbwechsel, Graustufen über die Dicke der hellen Farbe")),
        option("lithophan", tr("Lithophan (einfarbig, Gegenlicht)"), p.modus === "lithophan", tr("einfarbig hell, dunkel = dick – mit Licht dahinter betrachten")),
      ],
    },
    {
      id: "quelle", name: tr("Quelle"), ort: "seite", abschnitt: tr("Bild"),
      optionen: [
        option("datei", tr("Bilddatei"), quelle === "datei", tr("Bild wählen (B) oder Pfad ins Feld „Bild“")),
        ...TESTBILDER.map((t) => option(t, TESTBILD_NAMEN[t], quelle === t, t === "graukeil" ? tr("10 Graustufen als Kalibrierstreifen") : tr("eingebautes Testbild"))),
      ],
    },
  ];
  if (p.modus === "sw")
    g.push(
      {
        id: "reihenfolge", name: tr("Reihenfolge"), ort: "seite", abschnitt: tr("Filament"),
        optionen: [
          option("dunkel-unten", tr("Dunkel unten"), p.reihenfolge === "dunkel-unten", tr("Standard: helles Filament oben, Graustufen über seine Dicke (Weiß ist durchscheinend)")),
          option("hell-unten", tr("Hell unten"), p.reihenfolge === "hell-unten", tr("Dunkles Filament oben – deckt nach wenigen Schichten, also wenige Graustufen")),
        ],
      },
    );
  return g;
}

function infoZeilen(p: ReliefParameter, bild: Graubild | null, plan: ReliefPlan | null): InfoZeile[] {
  if (!bild || !plan)
    return [
      { wert: tr("Bild wählen (B): PNG, JPG oder WebP – oder ein Testbild (der Graukeil ist ein Kalibrierstreifen)") },
      { wert: p.modus === "sw" ? tr("Schwarz-Weiß: dunkles Filament unten, EIN Wechsel, darüber hell – der Grauton entsteht über die Dicke des hellen Filaments") : tr("Lithophan: einfarbig, mit Licht dahinter – dunkel = dick") },
    ];
  const z: InfoZeile[] = [{ name: tr("Bild"), wert: `${bild.name} · ${bild.quelle.breite} × ${bild.quelle.hoehe} px` }];
  const mitRahmen = plan.randX ? tr` · mit Rahmen ${zahl(plan.aussenBreite, 1)} × ${zahl(plan.aussenHoehe, 1)} mm (Rahmen ${zahl(plan.randX * plan.pX)} mm)` : "";
  z.push({ name: tr("Größe"), wert: `${zahl(plan.breite, 1)} × ${zahl(plan.hoehe, 1)} mm${mitRahmen}` });
  z.push({ name: tr("Dicke"), wert: tr`${zahl(plan.hMin)} bis ${zahl(plan.hMax)} mm` });
  if (p.modus === "sw") {
    const [unten, oben] = FILAMENT[p.reihenfolge];
    const h = wechselHinweis(plan, p);
    if (h && plan.wechsel !== null) {
      z.push({ name: tr("Wechsel"), wert: h });
      z.push({ name: tr("Filament"), wert: tr`${unten} bis Z ${zahl(plan.wechsel)}, darüber ${oben} – Graustufen über die Dicke des oberen Filaments` });
      const td = p.reihenfolge === "dunkel-unten" ? p.tdHell : p.tdDunkel;
      const oberstes = plan.reliefMax - plan.wechsel;
      if (oberstes < td) z.push({ name: tr("Vorschau"), wert: `${oben} oben höchstens ${zahl(oberstes)} mm < TD ${zahl(td)} – die hellsten Stellen decken nur zu ${Math.round((100 * oberstes) / td)} %` });
    } else z.push({ name: tr("Wechsel"), wert: tr`keiner – die Wechselhöhe ${zahl(plan.wechselWunsch)} liegt auf oder über dem Relief (alles ${unten})` });
  } else z.push({ name: tr("Filament"), wert: tr("einfarbig hell · mit Licht dahinter betrachten") });
  // HueForge und Lithophane drucken voll: eine Teilfüllung schiene durch das obere Filament bzw. gegen das Licht
  z.push({ name: tr("Slicer"), wert: tr`100 % Füllung einstellen${p.modus === "sw" ? tr(" · den Farbwechsel auf die Schicht über der Wechselhöhe setzen") : ""}` });
  const gedrosselt = plan.gedrosselt ? tr`, gesenkt von ${zahl(p.pxProMm, 1)} fürs Budget` : "";
  z.push({ name: tr("Netz"), wert: tr`${plan.px} × ${plan.py} px (${zahl(plan.pxProMm, 2)} px/mm${gedrosselt}) · ${plan.dreiecke.toLocaleString(gebiet())} Dreiecke` });
  z.push({ name: tr("Volumen"), wert: `${zahl(plan.volumen / 1000, 1)} cm³` });
  return z;
}

const HINWEIS_LEER = tr("Bild-Relief: Bild wählen (B), Pfad eintragen oder Testbild nehmen");
const HINWEIS_BILD = tr("Bild-Relief: Regler anpassen – Enter schreibt 3MF und STL");
const FERN_DIALOG = tr("Per Fern ohne Dialog: bild=\"/pfad/bild.png\" (absolut oder ~/…) oder quelle=graukeil");

// ── Ablauf ─────────────────────────────────────────────────────────────────────────────────────────────────

function feldSetzen(p: ReliefParameter, feld: string, wert: FeldWert, bild: Graubild | null): ReliefParameter | string {
  if (feld === "invertieren" || feld === "rahmen") return typeof wert === "boolean" ? { ...p, [feld]: wert } : tr`„${feld}“ ist an oder aus`;
  if (typeof wert !== "number" || !Number.isFinite(wert)) return tr`„${feld}“ nimmt eine Zahl`;
  if (feld === "hoehe") return bild ? { ...p, breite: klemmen((wert * bild.breite) / bild.hoehe, GRENZEN.breite) } : tr("Erst ein Bild wählen");
  if (feld === "wechsel") return { ...p, wechsel: wert > 0 ? wert : null };
  if (feld === "rahmenHoehe") return { ...p, rahmenHoehe: wert > 0 ? wert : null };
  if (feld === "budget") return { ...p, budget: Math.round(wert) };
  if (Object.hasOwn(GRENZEN, feld)) return { ...p, [feld]: klemmen(wert, GRENZEN[feld as ZahlFeld]) };
  return tr`Unbekanntes Feld „${feld}“`;
}

async function reliefBild(k: Kontext): Promise<void> {
  let p = startParameter();
  let bild: Graubild | null = null;
  let quelle: "datei" | TestbildId = "datei";
  let nr = 0;
  k.amEnde(() => {
    reliefVorschau.value = null;
    merken(p);
  });
  const laden = async (d: GewaehlteDatei) => {
    const neu = await dekodieren(d);
    k.signal.throwIfAborted();
    bild = neu;
    quelle = "datei";
  };
  // Dialog: true = ein Bild ist geladen, false = abgebrochen
  const dialog = async (): Promise<boolean> => {
    const d = await waehlen(BILD_ENDUNGEN);
    k.signal.throwIfAborted();
    if (!d) return false;
    await laden(d);
    return true;
  };
  if (k.quelle === "nutzer") {
    try {
      await dialog();
    } catch (e) {
      if (istAbbruch(e, k)) throw e;
      k.ablehnen(fehlerText(e));
    }
  }

  for (;;) {
    let plan: ReliefPlan | null = null;
    const b: Graubild | null = bild;
    if (b) {
      plan = planen(b, p);
      reliefVorschau.value = { bild: b, parameter: p, nr: ++nr };
    }
    const frage = k.frage({
      hinweis: b ? HINWEIS_BILD : HINWEIS_LEER,
      punkt: false,
      felder: felder(p, b, plan),
      gruppen: gruppen(p, quelle),
      wahl: [{ wert: "bild", name: tr("Bild wählen …"), taste: "b", hinweis: tr("PNG, JPG oder WebP") }],
      fertigErlaubt: true,
      info: infoZeilen(p, b, plan),
    });
    const a: Antwort = await frage;
    try {
      if (a.art === "fertig") {
        if (!b) {
          k.ablehnen(tr("Erst ein Bild wählen (B), einen Pfad eintragen oder ein Testbild nehmen"));
          continue;
        }
        if (await fertigstellen(k, b, p)) return;
        continue;
      }
      if (a.art === "wahl") {
        if (a.gruppe === undefined && a.wert === "bild") {
          if (k.quelle === "fern") k.ablehnen(FERN_DIALOG);
          else await dialog();
        } else if (a.gruppe === "quelle") {
          if (a.wert === "datei") {
            // vom Testbild zurück zur Datei: Dialog (abgebrochen → das Testbild bleibt); ferngesteuert über bild="…"
            if (quelle !== "datei") {
              if (k.quelle === "fern") k.ablehnen(FERN_DIALOG);
              else await dialog();
            }
          } else if ((TESTBILDER as readonly string[]).includes(a.wert)) {
            bild = testbild(a.wert as TestbildId);
            quelle = a.wert as TestbildId;
          } else k.ablehnen(tr`Unbekannte Quelle „${a.wert}“`);
        } else if (a.gruppe === "modus" && (a.wert === "sw" || a.wert === "lithophan")) p = varianteWechseln(p, { modus: a.wert });
        else if (a.gruppe === "reihenfolge" && (a.wert === "dunkel-unten" || a.wert === "hell-unten")) p = varianteWechseln(p, { reihenfolge: a.wert });
        else k.ablehnen(tr`Unbekannte Wahl „${a.gruppe ? `${a.gruppe}=` : ""}${a.wert}“`);
        continue;
      }
      if (a.art === "feld") {
        if (a.feld === "bild") {
          const pfad = String(a.wert).trim();
          if (pfad) await laden(await lesen(pfad, BILD_ENDUNGEN));
          continue;
        }
        const r = feldSetzen(p, a.feld, a.wert, b);
        if (typeof r === "string") k.ablehnen(r);
        else p = r;
        continue;
      }
      k.ablehnen(tr("Passt hier nicht – die Felder stehen im Panel, Enter rechnet und speichert"));
    } catch (e) {
      if (istAbbruch(e, k)) throw e;
      k.ablehnen(fehlerText(e));
    }
  }
}

// Netz rechnen, Dateien schreiben, melden. false = Speichern abgebrochen (der Befehl bleibt offen).
async function fertigstellen(k: Kontext, bild: Graubild, p: ReliefParameter): Promise<boolean> {
  await new Promise((r) => setTimeout(r, 0)); // die Oberfläche zeigt erst „rechnet …“
  k.signal.throwIfAborted();
  const plan = planen(bild, p);
  const basis = dateiBasis(bild.name, p.modus);
  const d = reliefDateien(plan, p, basis);
  k.signal.throwIfAborted();
  const speichern = speicherer();
  let ziel: string | null = null, zielStl: string | null = null, grund = "";
  if (!speichern) grund = tr("ohne Oberfläche");
  else {
    const projekt = projektPfad.peek();
    let ordner = projekt ? ordnerVon(projekt) : null;
    if (!ordner && k.quelle === "fern") ordner = bild.pfad ? ordnerVon(bild.pfad) : null;
    if (!ordner && k.quelle === "fern") grund = tr("Projekt ungespeichert und kein Bildpfad – erst projekt.speichern");
    else {
      ziel = await speichern(`${basis}.3mf`, d.dreimf, ordner ? `${ordner}${basis}.3mf` : null);
      if (ziel === null) {
        k.ablehnen(tr("Speichern abgebrochen – Enter speichert erneut"));
        return false;
      }
      const stlOrdner = ziel ? ordnerVon(ziel) : "";
      zielStl = await speichern(`${basis}.stl`, d.stl, stlOrdner ? `${stlOrdner}${basis}.stl` : null);
    }
  }
  const was = p.modus === "sw" ? tr("Relief") : tr("Lithophan");
  const kopf = ziel === null ? tr`${was} berechnet (nicht gespeichert – ${grund})` : ziel === "" ? tr`${was} heruntergeladen (3MF + STL)` : tr`${was} gespeichert: ${ziel}${zielStl ? " + STL" : ""}`;
  const teile = [kopf, ...(d.wechsel ? [d.wechsel] : [])];
  if (p.modus === "sw" && !d.wechsel) teile.push(tr("ohne Wechsel"));
  teile.push(tr`${zahl(plan.volumen / 1000, 1)} cm³, ${plan.dreiecke.toLocaleString(gebiet())} Dreiecke`);
  meldung.value = { text: teile.join(" · "), art: "info" };
  return true;
}

// Nach katalogAnmelden(): hängt die Ausführung an den Katalog-Eintrag (fehlt er, meldet sie ihn selbst an) und die
// Skript-Hilfe (befehle.liste), falls skript.ts sie noch nicht kennt
export function reliefAnmelden(): void {
  if (!befehl(RELIEF_ID)) befehlAnmelden(reliefEintrag());
  ausfuehrungSetzen(RELIEF_ID, reliefBild);
  if (!befehl(RELIEF_ID)?.skript) skriptSetzen(RELIEF_ID, RELIEF_SKRIPT);
}
