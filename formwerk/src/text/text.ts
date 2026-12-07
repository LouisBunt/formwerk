// Text zu Objekt (seit 0.8): Erzeuger „text“ über den Erzeuger-Rahmen und
// „Text auf Fläche“ – Befehl erzeuger.text, Taste t.
//
// Frei (nichts oder ein Text gewählt): ein neuer Körper in Drucklage mittig um den Ursprung, bearbeitbar über den Rahmen
// (Umschalt+E, Parameter ändern, erzeuger.setzen). erhaben: Buchstaben `tiefe` hoch, optional auf einem Sockel
// (Rundrechteck um den Text + `rand`); graviert: Sockel-Platte (0 = automatisch Tiefe + 2 mm) mit eingetieftem Text.
// Auf Fläche (genau eine ebene Fläche gewählt): erhaben aufgesetzt bzw. graviert in diesen Körper – ein Boolean,
// der Körper wird flach (Erzeuger und Merkmale entfallen). Lesrichtung: x = Welt-oben × Normale
// (Vorderseite liest sich von vorn, Oberseite von vorn nach hinten), dazu `drehung`; der Text sitzt mittig auf der
// Fläche.
// Regeln: Werkzeuge treten 0,5 mm aus (Gravur), Anbauten sind 0,01 mm versenkt; `fase` fast die
// Oberkanten der Schrift (erhaben: Buchstaben oben, graviert: der Rand der Gravur) – Überstandsregel Fase + 0,5 mm.
// Machbarkeit mit festen Grenzen (Steg 0,4 · Spalt 0,4 · Wand 0,9): erhaben prüft Stege (zu schmal = nicht
// machbar, mit Mindesthöhe), graviert
// Spalte (zu schmal = Warnung) – Info-Zeilen und Hinweis beim Übernehmen.
// Schrift: Name aus der Systemliste (Suche + Trefferliste) oder eigene Datei (Pfad, Index in Sammlungen); variable
// Schriften mit Reglern für wght/wdth/opsz/slnt/ital (0 = Standard der Schrift), weitere Achsen als Text
// („GRAD=50, XTRA=400“). Fehlt die Schrift, meldet der Bau das mit Namen – nie ein stiller Ersatz.
// Katalog-Eintrag (TEXT_KATALOG) und Taste stehen in befehle/katalog.ts bzw. befehle/tasten.ts, angemeldet wird mit textAnmelden().

import type { Font } from "fontkit";
import { z } from "zod";
import { vorschauErsetzt, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { Abbruch, type Feld, type InfoZeile, type Kontext, meldung, type WahlGruppe, type WahlOption } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, type Befehl, befehl, skriptSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import { antwortAnwenden, erzeugerAusfuehrung, fragenMitWerten, startParameter } from "../erzeuger/ablauf.ts";
import { erzeugerAnmelden, erzeugerDef } from "../erzeuger/registry.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef, Fragen, PlanErgebnis } from "../erzeuger/typen.ts";
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { enthaelt, grenzen, type Kontur2D, type P2, type Ring, versetzen } from "../geometrie/kontur2d.ts";
import { FESTE_GRENZEN, machbarkeit, type MachbarkeitGrenzen, mindestFaktor } from "../geometrie/machbarkeit.ts";
import { BETT, konturHochziehen } from "../geometrie/profilbau.ts";
import type { Ebene, FlaechenInfo, Handle, KernV2, Matrix4, Tag, TagHistorie } from "../kern2/protokoll.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { aehnlichkeit } from "../werkzeuge/bohrgeometrie.ts";
import { aufEbene, EINS, einheit, invers, kreuz, laenge, mal, minus, plus, punkt, richtungAnwenden } from "../werkzeuge/mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "../werkzeuge/merkmale.ts";
import { faseErlaubt, kantenInEbene, rundquaderBauen, UEBERSTANDSREGEL } from "../werkzeuge/rundrechteck.ts";
import { type BauHilfe, type Gebaut, verdraengtFreigeben } from "../werkzeuge/werkzeugbau.ts";
import { vorgabenMerken } from "../zustand/einstellungen.ts";
import { farbEbenen, normal, type SchriftAchse, schriftAufloesen, schriftDatei, type SchriftEintrag, SchriftFehler, schriftenBericht, schriftenEinlesen, schriftListe, schriftOeffnen, schriftSofort, schriftSuchen } from "./schriften.ts";
import { AUSRICHTUNGEN, MAX_ZEICHEN, textKontur, TextFehler, type TextErgebnis, verschieben, zeilenTeilen } from "./textkontur.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const TEXT_ART = "text";
export const TEXT_BEFEHL = "erzeuger.text";
export const ARTEN = ["erhaben", "graviert"] as const;
export const REGLER_ACHSEN = ["wght", "wdth", "opsz", "slnt", "ital"] as const;
export const SCHRIFT_ENDUNGEN = [".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"];
export const VERSENKT = 0.01; // Anbau in Fläche/Sockel
export const AUSTRITT = 0.5; // Gravur-Werkzeug tritt oben aus
export const SOCKEL_AUTO = 2; // graviert ohne Sockelangabe: Platte = Tiefe + 2 mm
export const SOCKEL_RADIUS = 2; // Eckradius des Sockels höchstens (und höchstens der Rand)
const MACHBARKEIT_PUNKTE = 60_000; // darüber (sehr lange Texte) keine Machbarkeit – sie würde Sekunden dauern
const TREFFER = 40; // Einträge der Trefferliste

export const TEXT_KATALOG: Befehl = {
  typ: "baustein",
  kategorie: "vorlagen",
  id: TEXT_BEFEHL,
  name: tr("Text"),
  suchbegriffe: ["text", "schrift", "beschriftung", "schild", "gravur", "gravieren", "erhaben", "font", "lettering", "emboss", "engrave", "buchstaben", "name", "label"],
  gruppe: "erzeuger",
  symbol: "T",
  beschreibung: tr("Text als Körper mit jeder installierten Schrift (TTF, OTF, TTC, WOFF, variabel) – erhaben oder graviert, frei mit Sockel oder auf eine gewählte ebene Fläche"),
};

export const TextSchema = z.object({
  text: z.string().max(4 * MAX_ZEICHEN),
  suche: z.string().max(200),
  schrift: z.string().max(300),
  datei: z.string().max(4096),
  index: z.number().int().min(0).max(255),
  hoehe: z.number().min(0.5).max(1000),
  tiefe: z.number().min(0.1).max(200),
  art: z.enum(ARTEN),
  ausrichtung: z.enum(["links", "mitte", "rechts"]),
  kursiv: z.number().min(-45).max(45),
  laufweite: z.number().min(-50).max(100),
  zeilenabstand: z.number().min(0.3).max(5),
  sockel: z.number().min(0).max(100),
  rand: z.number().min(0).max(100),
  fase: z.number().min(0).max(20),
  drehung: z.number().min(-360).max(360),
  wght: z.number().min(0).max(1000),
  wdth: z.number().min(0).max(1000),
  opsz: z.number().min(0).max(1000),
  slnt: z.number().min(-90).max(90),
  ital: z.number().min(0).max(1),
  achsen: z.string().max(500),
});
export type TextParameter = z.infer<typeof TextSchema>;

// Bevorzugte Standardschrift (fett druckt sich besser), sonst die erste der Liste
const BEVORZUGT = ["DejaVu Sans Bold", "Liberation Sans Bold", "Noto Sans Bold", "Arial Bold", "Arial Fett", "Segoe UI Bold", "Adwaita Sans Bold", "Cantarell Bold", "DejaVu Sans", "Liberation Sans Regular", "Arial", "Noto Sans Regular"]; // sprache: fest
export function standardSchrift(liste: readonly SchriftEintrag[] = schriftListe()): string {
  for (const n of BEVORZUGT) {
    const e = liste.find((x) => normal(x.name) === normal(n));
    if (e) return e.name;
  }
  return liste[0]?.name ?? "";
}

export function textVorgaben(): TextParameter {
  return {
    text: "FORMWERK", suche: "", schrift: standardSchrift(), datei: "", index: 0, hoehe: 10, tiefe: 2, art: "erhaben", ausrichtung: "mitte",
    kursiv: 0, laufweite: 0, zeilenabstand: 1, sockel: 0, rand: 3, fase: 0, drehung: 0, wght: 0, wdth: 0, opsz: 0, slnt: 0, ital: 0, achsen: "",
  };
}

// „GRAD=50, XTRA=400“ → {GRAD: 50, XTRA: 400}
export function achsenLesen(text: string): Record<string, number> {
  const r: Record<string, number> = {};
  // Trenner: Semikolon, Leerraum oder ein Komma vor dem nächsten Tag (sonst ist das Komma Dezimalzeichen: 400,5)
  for (const teil of text.split(/[;\s]+|,(?=\s*[A-Za-z])/).filter(Boolean)) {
    const m = /^([A-Za-z0-9 ]{1,4})=(-?\d+(?:[.,]\d+)?)$/.exec(teil);
    if (!m) throw new TextFehler(tr`Achse „${teil}“: Form TAG=Zahl, z. B. GRAD=50`);
    r[m[1]] = Number(m[2].replace(",", "."));
  }
  return r;
}
/** Achswerte für fontkit: Regler (0 = Standard der Schrift) und weitere Achsen aus dem Text. */
export function achsenWerte(p: Pick<TextParameter, (typeof REGLER_ACHSEN)[number] | "achsen">): Record<string, number> {
  const r: Record<string, number> = achsenLesen(p.achsen);
  for (const a of REGLER_ACHSEN) if (p[a] !== 0) r[a] = p[a];
  return r;
}

export interface TextPlan {
  p: TextParameter;
  sockel: number; // wirksam (graviert: auto)
  achsen: Record<string, number>;
  profil: Readonly<MachbarkeitGrenzen>; // feste Grenzen (FESTE_GRENZEN)
  vorab: "nichts" | "satz" | "alles"; // was der Plan schon in seiner Info zeigt (der Bau ergänzt nur den Rest)
}

const mm = (x: number) => Number(x.toFixed(3)).toLocaleString(gebiet());
const kurz = (t: string, n = 24) => {
  const z = zeilenTeilen(t).filter((x) => x.trim()).join(" ");
  return [...z].length > n ? `${[...z].slice(0, n - 1).join("")}…` : z;
};

export function textPlan(p: TextParameter, o: { flaeche?: boolean } = {}): PlanErgebnis<TextPlan> {
  if (!zeilenTeilen(p.text).some((z) => z.trim())) return { ok: false, fehler: tr("Text eingeben"), feld: "text" };
  if ([...p.text].length > MAX_ZEICHEN) return { ok: false, fehler: tr`Höchstens ${MAX_ZEICHEN} Zeichen`, feld: "text" };
  if (!p.datei.trim() && !p.schrift.trim()) return { ok: false, fehler: tr("Schrift wählen (Suche) oder eigene Schriftdatei angeben"), feld: "schrift" };
  let achsen: Record<string, number>;
  try {
    achsen = achsenWerte(p);
  } catch (e) {
    return { ok: false, fehler: e instanceof Error ? e.message : String(e), feld: "achsen" };
  }
  const sockel = o.flaeche ? 0 : p.art === "graviert" && p.sockel === 0 ? Math.round((p.tiefe + SOCKEL_AUTO) * 1000) / 1000 : p.sockel;
  if (!o.flaeche && p.art === "graviert" && !(sockel > p.tiefe)) return { ok: false, fehler: tr`Die Gravur (${mm(p.tiefe)} mm) braucht einen dickeren Sockel – mehr als ${mm(p.tiefe)} mm oder 0 = automatisch`, feld: "sockel" };
  if (p.fase > 0 && !faseErlaubt(p.tiefe, p.fase))
    return { ok: false, fehler: tr`Fase höchstens ${mm(Math.max(0, p.tiefe - UEBERSTANDSREGEL))} mm (Tiefe − ${mm(UEBERSTANDSREGEL)} mm, Überstandsregel)`, feld: "fase" };
  const info: InfoZeile[] = [];
  if (!o.flaeche && sockel > 0) info.push({ name: tr("Sockel"), wert: tr`${mm(sockel)} mm${p.art === "graviert" && p.sockel === 0 ? tr(" (automatisch: Tiefe + 2 mm)") : ""}, Rand ${mm(p.rand)} mm` });
  const plan: TextPlan = { p, sockel, achsen, profil: FESTE_GRENZEN, vorab: "nichts" };
  // Liste eingelesen und Name unbekannt: gleich melden (der Bau würde es auch)
  if (!p.datei.trim() && schriftenBericht() && !schriftAufloesen(p.schrift)) {
    void schriftenEinlesen(); // vielleicht gerade installiert: beim nächsten Plan bekannt
    return { ok: false, fehler: tr`Schrift „${p.schrift}“ ist hier nicht installiert – eine andere wählen (Suche) oder die Schriftdatei angeben`, feld: "schrift" };
  }
  // Schrift schon geöffnet: Satz und Machbarkeit sofort in der Info (sonst nach dem ersten Bau)
  if (!o.flaeche) {
    try {
      const g = textGeometrieSofort(plan);
      if (g) {
        info.push(...geometrieInfo(g));
        plan.vorab = g.pruefung ? "alles" : "satz";
      }
    } catch (e) {
      if (e instanceof TextFehler) return { ok: false, fehler: e.message, feld: "text" };
      throw e;
    }
  }
  return { ok: true, plan, info };
}

// ── Schrift finden ──────────────────────────────────────────────────────────────────────────────────────

/** Schnitt zu den Parametern: eigene Datei (mit Index) oder Name aus der Liste. Wirft SchriftFehler mit Grund. */
export async function schriftFinden(p: Pick<TextParameter, "datei" | "index" | "schrift">): Promise<SchriftEintrag> {
  const pfad = p.datei.trim();
  if (pfad) {
    const schnitte = await schriftDatei(pfad);
    const e = schnitte[p.index];
    if (!e) throw new SchriftFehler(tr`${pfad} enthält ${schnitte.length} Schnitt${schnitte.length === 1 ? "" : "e"} – Index ${p.index} gibt es nicht`);
    return e;
  }
  if (!schriftenBericht()) await schriftenEinlesen();
  let e = schriftAufloesen(p.schrift);
  if (!e) {
    await schriftenEinlesen(); // vielleicht gerade installiert
    e = schriftAufloesen(p.schrift);
  }
  if (!e) {
    const b = schriftenBericht();
    throw new SchriftFehler(tr`Schrift „${p.schrift}“ ist hier nicht installiert – eine andere wählen (Suche) oder die Schriftdatei angeben${b?.meldung ? ` (${b.meldung})` : ""}`);
  }
  return e;
}

// Synchron für die Fragen: was gerade gilt (ohne Laden)
function eintragJetzt(p: TextParameter): SchriftEintrag | null {
  if (p.datei.trim()) return schriftListe().find((e) => e.pfad === p.datei.trim() && e.index === p.index) ?? null;
  return schriftAufloesen(p.schrift);
}

// ── Satz, Machbarkeit ───────────────────────────────────────────────────────────────────────────────────

export interface TextGeometrie {
  eintrag: SchriftEintrag;
  satz: TextErgebnis;
  kontur: Kontur2D; // mittig um (0, 0)
  info: InfoZeile[]; // Satz: Schrift, Größe, fehlende Zeichen
  pruefung: { info: InfoZeile[]; machbar: boolean } | null; // Machbarkeit, null = nicht gerechnet
  hinweise: string[]; // fürs Übernehmen
}

const punkte = (k: Kontur2D) => k.reduce((s, t) => s + t.aussen.length + t.loecher.reduce((l, r) => l + r.length, 0), 0);
const skaliert = (k: Kontur2D, f: number): Kontur2D => {
  const r = (ring: Ring): Ring => ring.map(([x, y]): P2 => [x * f, y * f]);
  return k.map((t) => ({ aussen: r(t.aussen), loecher: t.loecher.map(r) }));
};

/** Machbarkeit der Schrift: erhaben = Stege (hart), graviert = Spalte (Warnung). */
export function textMachbarkeit(kontur: Kontur2D, art: TextParameter["art"], profil: Readonly<MachbarkeitGrenzen> = FESTE_GRENZEN, o: { kleinteile?: boolean; hoehe?: number } = {}): { info: InfoZeile[]; hinweise: string[]; machbar: boolean } {
  if (punkte(kontur) > MACHBARKEIT_PUNKTE) return { info: [{ name: tr("Machbarkeit"), wert: tr("übersprungen (sehr langer Text)") }], hinweise: [], machbar: true };
  const opt = { ecken: false, kleinteil: o.kleinteile ? undefined : (false as const) };
  const r = machbarkeit(art === "erhaben" ? { steg: kontur } : { spalt: kontur }, profil, opt);
  const info: InfoZeile[] = [];
  const hinweise: string[] = [];
  if (r.stufe === "ok") {
    info.push({ name: tr("Machbarkeit"), wert: art === "erhaben" ? tr`Stege ≥ ${mm(r.grenzen.steg)} mm – druckbar` : tr`Spalte ≥ ${mm(r.grenzen.spalt)} mm – bleiben offen` });
    return { info, hinweise, machbar: true };
  }
  const texte = [...new Set(r.befunde.map((b) => b.text))];
  for (const t of texte.slice(0, 3)) info.push({ name: tr("Machbarkeit"), wert: t });
  if (texte.length > 3) info.push({ name: tr("Machbarkeit"), wert: tr`… ${texte.length - 3} weitere Stellen` });
  if (!r.machbar) {
    let mindest = "";
    if (o.hoehe && punkte(kontur) * 10 <= MACHBARKEIT_PUNKTE) {
      const f = mindestFaktor((x) => machbarkeit({ steg: skaliert(kontur, x) }, profil, { ...opt, kleinteil: false, bahnen: false }).machbar, { von: 1, bis: 8, genauigkeit: 0.02 });
      if (f !== null) mindest = tr` – ab etwa ${mm(Math.ceil(o.hoehe * f * 10) / 10)} mm Höhe druckbar`;
    }
    info.push({ name: tr("Machbarkeit"), wert: tr`nicht machbar: Stege unter ${mm(r.grenzen.steg)} mm fallen im Druck weg${mindest}` });
    hinweise.push(tr`Text: Stege unter ${mm(r.grenzen.steg)} mm fallen im Druck weg${mindest || tr(" – größer oder eine fettere Schrift wählen")}`);
  } else if (r.befunde.some((b) => b.art === "spalt")) hinweise.push(tr`Text: Gravur stellenweise schmaler als ${mm(r.grenzen.spalt)} mm – schließt sich im Druck vermutlich`);
  return { info, hinweise, machbar: r.machbar };
}

interface GeometrieOptionen {
  flaeche?: boolean;
  massstab?: number; // Körper-Einheiten je mm (Fläche eines skaliert platzierten Körpers)
  pruefen?: boolean; // Machbarkeit mitrechnen (Standard ja; der Plan rechnet sie nicht – 0,1–0,3 s je Text)
}
const geometrien = new Map<string, TextGeometrie>(); // zuletzt gerechnete (Plan und Bau teilen sie)

/** Setzen, mittig legen, optional Machbarkeit – synchron mit schon geöffneter Schrift (zwischengespeichert). Die
 *  Satz-Info steht in `info`, Machbarkeit (falls gerechnet) in `pruefung`, Hinweise fürs Übernehmen in `hinweise`. */
export function geometrieRechnen(eintrag: SchriftEintrag, font: Font, plan: TextPlan, o: GeometrieOptionen = {}): TextGeometrie {
  const p = plan.p;
  const s = o.massstab ?? 1;
  const pruefen = o.pruefen !== false;
  const k = JSON.stringify([eintrag.pfad, eintrag.index, eintrag.name, plan.achsen, p.text, p.hoehe, p.laufweite, p.zeilenabstand, p.kursiv, p.ausrichtung, p.art, plan.sockel, p.schrift, p.datei, plan.profil, !!o.flaeche, s]);
  const voll = geometrien.get(`${k}|1`);
  const alt = voll ?? (pruefen ? undefined : geometrien.get(`${k}|0`));
  if (alt) return alt;
  const satz = textKontur(font, p.text, { hoehe: p.hoehe / s, laufweite: p.laufweite / s, zeilenabstand: p.zeilenabstand, kursiv: p.kursiv, ausrichtung: p.ausrichtung, ebenen: farbEbenen(font) });
  if (!satz.kontur.length || !satz.grenzen) {
    throw new TextFehler(satz.fehlend.length ? tr`Die Schrift „${eintrag.name}“ hat keines dieser Zeichen: ${satz.fehlend.join(" ")}` : tr("Der Text hat keine sichtbaren Zeichen"));
  }
  const g = satz.grenzen;
  const kontur = verschieben(satz.kontur, -(g.min[0] + g.max[0]) / 2, -(g.min[1] + g.max[1]) / 2);
  const breite = (g.max[0] - g.min[0]) * s, hoehe = (g.max[1] - g.min[1]) * s;
  const info: InfoZeile[] = [
    { name: tr("Schrift"), wert: `${eintrag.name} · ${eintrag.format.toUpperCase()}${eintrag.achsen.length ? " · variabel" : ""}${eintrag.quelle === "datei" ? tr(" · eigene Datei") : ""}${normal(eintrag.name) !== normal(p.schrift) && !p.datei.trim() ? tr` (für „${p.schrift}“)` : ""}` },
    { name: tr("Größe"), wert: tr`Versalhöhe ${mm(p.hoehe)} mm · Schriftgröße ${mm(satz.groesse * s)} mm · Text ${mm(breite)} × ${mm(hoehe)} mm` },
  ];
  const hinweise: string[] = [];
  if (satz.ohneSatz) info.push({ name: tr("Satz"), wert: tr`ohne Kerning und Ligaturen – die OpenType-Tabellen dieser Schrift sind fehlerhaft (${satz.ohneSatz})` });
  if (satz.fehlend.length) {
    info.push({ name: tr("Fehlt"), wert: tr`Zeichen ohne Glyph in dieser Schrift: ${satz.fehlend.join(" ")}` });
    hinweise.push(tr`Text: „${eintrag.name}“ hat keine Glyphen für ${satz.fehlend.join(" ")} – ausgelassen`);
  }
  let pruefung: TextGeometrie["pruefung"] = null;
  if (pruefen) {
    const m = textMachbarkeit(s === 1 ? kontur : skaliert(kontur, s), p.art, plan.profil, { kleinteile: !o.flaeche && p.art === "erhaben" && plan.sockel === 0, hoehe: p.hoehe });
    pruefung = { info: m.info, machbar: m.machbar };
    hinweise.push(...m.hinweise);
  }
  const r: TextGeometrie = { eintrag, satz, kontur, info, pruefung, hinweise };
  geometrien.set(`${k}|${pruefen ? 1 : 0}`, r);
  while (geometrien.size > 12) geometrien.delete(geometrien.keys().next().value!);
  return r;
}

/** Schrift laden (Liste, Datei, fontkit), dann geometrieRechnen (mit Machbarkeit). */
export async function textGeometrie(plan: TextPlan, o: GeometrieOptionen = {}): Promise<TextGeometrie> {
  const eintrag = await schriftFinden(plan.p);
  return geometrieRechnen(eintrag, await schriftOeffnen(eintrag, plan.achsen), plan, o);
}

/** Ohne Laden und ohne Machbarkeit (außer sie liegt schon vor): mit schon geöffneter Schrift sofort, sonst null. */
export function textGeometrieSofort(plan: TextPlan, o: GeometrieOptionen = {}): TextGeometrie | null {
  const e = eintragJetzt(plan.p);
  const f = e && schriftSofort(e, plan.achsen);
  return e && f ? geometrieRechnen(e, f, plan, { ...o, pruefen: false }) : null;
}

/** Alle Info-Zeilen einer Geometrie (Satz, dann Machbarkeit). */
export const geometrieInfo = (g: TextGeometrie): InfoZeile[] => [...g.info, ...(g.pruefung?.info ?? [])];

// ── Körper ──────────────────────────────────────────────────────────────────────────────────────────────

export interface KoerperAuftrag {
  kontur: Kontur2D; // in der Ebene (u, v)
  ebene: Ebene; // Boden bzw. Fläche; die Normale zeigt nach außen (Erhebung)
  art: TextParameter["art"];
  tiefe: number;
  fase: number;
  sockel?: { hoehe: number; rand: number }; // nur frei
  ziel?: Handle; // auf Fläche: dieser Körper
}
export interface TextGebaut extends Gebaut {
  historien: TagHistorie[];
}

/** Text-Körper bauen (Kern): frei, auf Sockel oder in/auf einem Körper. Gibt nichts frei (zwischen: entbehrlich). */
export async function textKoerperBauen(kern: KernV2, a: KoerperAuftrag, h: BauHilfe = {}): Promise<TextGebaut> {
  const signal = h.signal;
  const zwischen: Handle[] = [];
  const historien: TagHistorie[] = [];
  const neu = (x: Handle) => {
    h.belegen?.(x);
    return x;
  };
  const n = einheit(a.ebene.normale);
  const versetzt = (d: number): Ebene => ({ ...a.ebene, ursprung: plus(a.ebene.ursprung, mal(n, d)) });
  let ziel = a.ziel;
  let basis = 0; // Höhe der Bezugsfläche über der Ebene (Sockel-Oberseite)
  if (!ziel && a.sockel && a.sockel.hoehe > 0) {
    const g = grenzen(a.kontur)!;
    const r = a.sockel.rand;
    const sq = await rundquaderBauen(kern, {
      ebene: a.ebene, mitte: [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2], breite: g.max[0] - g.min[0] + 2 * r, tiefe: g.max[1] - g.min[1] + 2 * r,
      radius: Math.min(r, SOCKEL_RADIUS), hoehe: a.sockel.hoehe,
    }, { signal, belegen: h.belegen });
    zwischen.push(...sq.zwischen, sq.handle);
    ziel = sq.handle;
    basis = a.sockel.hoehe;
  }
  if (a.art === "graviert" && !ziel) throw new TextFehler(tr("Gravur ohne Sockel oder Fläche"));
  const opt = { signal, belegen: h.belegen };
  const r = a.art === "erhaben"
    ? ziel
      ? await konturHochziehen(kern, a.kontur, { ...opt, ebene: versetzt(basis - VERSENKT), hoehe: a.tiefe + VERSENKT, boolean: { art: "vereinen", ziel } })
      : await konturHochziehen(kern, a.kontur, { ...opt, ebene: a.ebene, hoehe: a.tiefe })
    : await konturHochziehen(kern, a.kontur, { ...opt, ebene: versetzt(basis - a.tiefe), hoehe: a.tiefe + AUSTRITT, boolean: { art: "abziehen", ziel: ziel! } });
  zwischen.push(...r.zwischen);
  let handle = r.koerper[0];
  if (r.historie) historien.push(r.historie);
  if (a.fase > 0) {
    const oben = a.art === "erhaben" ? basis + a.tiefe : basis;
    const info = await kern.anfrage("info", { handle }, { signal });
    const bereich = versetzen(a.kontur, a.fase + 0.05);
    const kanten: Tag[] = kantenInEbene(info, a.ebene, oben, 1e-5).filter((t) => {
      const k = info.kanten.find((x) => x.tag === t)!;
      return enthaelt(bereich, aufEbene(a.ebene, k.mitte)) !== "aussen";
    });
    if (!kanten.length) throw new TextFehler(tr("Keine Kanten für die Fase gefunden"));
    try {
      const f = await kern.anfrage("fase", { koerper: handle, kanten, breite: a.fase }, { signal });
      zwischen.push(handle);
      handle = neu(f.koerper);
      historien.push(f.historie);
    } catch (e) {
      if (signal?.aborted || (e as { code?: string } | null)?.code === "abgebrochen") throw e;
      throw new TextFehler(tr`Die Fase ${mm(a.fase)} mm passt nicht an diese Schrift (zu schmale Stellen) – kleiner wählen oder 0`);
    }
  }
  return { handle, zwischen, historien };
}

// ── Erzeuger ────────────────────────────────────────────────────────────────────────────────────────────

const teilName = (p: TextParameter) => tr`Text „${kurz(p.text)}“`;

export async function textBauen(kern: KernV2, plan: TextPlan, o: BauOptionen): Promise<BauErgebnis> {
  const p = plan.p;
  const g = await textGeometrie(plan);
  const schluessel = `text|${JSON.stringify([g.eintrag.pfad, g.eintrag.index, plan.achsen, p.text, p.hoehe, p.tiefe, p.art, p.ausrichtung, p.kursiv, p.laufweite, p.zeilenabstand, plan.sockel, p.rand, p.fase])}`;
  const handle = await o.cache.teil(schluessel, (h) =>
    textKoerperBauen(kern, { kontur: g.kontur, ebene: BETT, art: p.art, tiefe: p.tiefe, fase: p.fase, ...(plan.sockel > 0 && { sockel: { hoehe: plan.sockel, rand: p.rand } }) }, { signal: h.signal ?? o.signal, belegen: h.belegen }),
  );
  const box = grenzen(g.kontur);
  return { daten:{breite:box ? box.max[0]-box.min[0] : 0,hoehe:box ? box.max[1]-box.min[1] : 0,tiefe:p.tiefe}, teile: [{ rolle: "text", name: teilName(p), handle, anordnung: EINS, druckOben: [0, 0, 1], druckbar: true }], info: plan.vorab === "alles" ? [] : plan.vorab === "satz" ? (g.pruefung?.info ?? []) : geometrieInfo(g), hinweise: g.hinweise };
}

const SCHRIFT = tr("Schrift");
const SATZ = tr("Satz");
const SOCKEL = tr("Sockel und Kante");
const LAGE = tr("Lage");
const seite = (abschnitt: string, f: Feld): Feld => ({ ort: "seite", abschnitt, ...f });
const ACHS_NAMEN: Record<string, string> = { wght: tr("Gewicht"), wdth: tr("Breite"), opsz: tr("Optische Größe"), slnt: tr("Neigung"), ital: tr("Kursiv") };
const dateiname = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function trefferOptionen(p: TextParameter): WahlOption[] {
  const jetzt = schriftAufloesen(p.schrift);
  const liste = schriftSuchen(p.suche, TREFFER).filter((e) => e.quelle === "system");
  const alle = jetzt && !liste.includes(jetzt) ? [jetzt, ...liste] : liste;
  const opt = alle.map((e): WahlOption => ({ wert: e.name, name: e.name, hinweis: `${e.format.toUpperCase()}${e.achsen.length ? " · variabel" : ""} · ${dateiname(e.pfad)}${e.format === "ttc" ? ` #${e.index}` : ""}` }));
  // Der gespeicherte Name bleibt wählbar, auch wenn er (noch) nicht aufgelöst ist
  if (p.schrift && !opt.some((o) => o.wert === p.schrift)) opt.unshift({ wert: p.schrift, name: p.schrift, hinweis: jetzt ? `→ ${jetzt.name}` : tr("nicht installiert"), gesperrt: !jetzt });
  return opt;
}

export function textFragen(p: TextParameter, o: { flaeche?: boolean } = {}): Fragen {
  const e = eintragJetzt(p);
  const felder: Feld[] = [
    { id: "text", name: tr("Text"), art: "text", platzhalter: tr("Text – neue Zeile mit \\n") },
    { id: "hoehe", name: tr("Höhe"), einheit: "mm", min: 0.5, max: 1000 },
    { id: "tiefe", name: p.art === "graviert" ? tr("Tiefe") : tr("Höhe erhaben"), einheit: "mm", min: 0.1, max: 200 },
    seite(SCHRIFT, { id: "suche", name: tr("Suche"), art: "text", platzhalter: tr("Name, z. B. dejavu bold") }),
    seite(SCHRIFT, { id: "datei", name: tr("Eigene Datei"), art: "datei", endungen: [...SCHRIFT_ENDUNGEN], platzhalter: tr("Pfad – leer: Liste") }),
  ];
  const datei = p.datei.trim();
  if (datei) {
    const n = schriftListe().filter((x) => x.pfad === datei).length; // 0: noch nicht geladen
    if (n !== 1) felder.push(seite(SCHRIFT, { id: "index", name: tr("Schnitt (Sammlung)"), min: 0, max: n > 1 ? n - 1 : 255, schritt: 1 }));
  }
  const achsen: SchriftAchse[] = e?.achsen.filter((a) => !a.versteckt) ?? [];
  for (const a of achsen) {
    if (!(REGLER_ACHSEN as readonly string[]).includes(a.tag)) continue;
    felder.push(seite(SCHRIFT, { id: a.tag, name: `${ACHS_NAMEN[a.tag] ?? a.name} (${a.tag}, 0 = ${mm(a.standard)})`, art: "regler", min: Math.min(0, a.min), max: a.max, schritt: a.max - a.min > 20 ? 1 : 0.05 }));
  }
  if (achsen.some((a) => !(REGLER_ACHSEN as readonly string[]).includes(a.tag)) || p.achsen)
    felder.push(seite(SCHRIFT, { id: "achsen", name: tr`Weitere Achsen (${achsen.filter((a) => !(REGLER_ACHSEN as readonly string[]).includes(a.tag)).map((a) => a.tag).join(", ") || "TAG=Wert"})`, art: "text", platzhalter: tr("z. B. GRAD=50") }));
  felder.push(
    seite(SATZ, { id: "kursiv", name: tr("Kursiv-Neigung"), art: "regler", einheit: "°", min: -30, max: 30, schritt: 1 }),
    seite(SATZ, { id: "laufweite", name: tr("Laufweite"), art: "regler", einheit: "mm", min: -2, max: 10, schritt: 0.05 }),
    seite(SATZ, { id: "zeilenabstand", name: tr("Zeilenabstand"), art: "regler", einheit: "×", min: 0.5, max: 3, schritt: 0.05 }),
  );
  if (!o.flaeche) {
    felder.push(
      seite(SOCKEL, { id: "sockel", name: p.art === "graviert" ? tr("Sockel (0 = Tiefe + 2)") : tr("Sockel (0 = ohne)"), einheit: "mm", min: 0, max: 100, schritt: 0.2 }),
      seite(SOCKEL, { id: "rand", name: tr("Rand um den Text"), einheit: "mm", min: 0, max: 100, schritt: 0.5 }),
    );
  } else felder.push(seite(LAGE, { id: "drehung", name: tr("Drehung"), art: "regler", einheit: "°", min: -180, max: 180, schritt: 1 }));
  felder.push(seite(SOCKEL, { id: "fase", name: tr("Fase (0 = ohne)"), einheit: "mm", min: 0, max: Math.max(0, p.tiefe - UEBERSTANDSREGEL), schritt: 0.1 }));
  const gruppen: WahlGruppe[] = [
    { id: "art", name: tr("Art"), taste: "a", optionen: [{ wert: "erhaben", name: tr("erhaben"), hinweis: o.flaeche ? tr("auf die Fläche gesetzt") : tr("Buchstaben stehen auf dem Boden bzw. Sockel") }, { wert: "graviert", name: tr("graviert"), hinweis: o.flaeche ? tr("in die Fläche vertieft") : tr("in eine Sockel-Platte vertieft") }] },
    { id: "ausrichtung", name: tr("Ausrichtung"), taste: "r", ort: "seite", abschnitt: SATZ, optionen: AUSRICHTUNGEN.map((w) => ({ wert: w, name: w })) },
  ];
  if (!datei) gruppen.push({ id: "schrift", name: tr("Schrift"), ort: "seite", abschnitt: SCHRIFT, kompakt: true, optionen: trefferOptionen(p) });
  const b = schriftenBericht();
  const info: InfoZeile[] = [];
  if (b) info.push({ name: tr("Schriften"), wert: b.meldung ?? tr`${b.anzahl} installiert${b.ohneUmrisse ? tr` (+${b.ohneUmrisse} ohne Umrisse)` : ""} · eingelesen in ${mm(b.dauerMs / 1000)} s` });
  if (o.flaeche) info.push({ name: tr("Fläche"), wert: tr("Der Körper wird flach – Parameter ändern geht danach nicht mehr") });
  return { felder, gruppen, info, hinweis: o.flaeche ? tr("Text auf Fläche – Text tippen, Enter übernimmt") : undefined };
}

export const TEXT_SKRIPT: SkriptHilfe = {
  ablauf: [
    tr("Eine Frage in Schleife: Text mit „text=…“ (Zeilen mit \\n trennen), Höhe und Tiefe als Zahlen „H T“ (mm, Versalhöhe); „fertig“ legt den Text an"),
    "Schrift: „suche=dejavu bold“ füllt die Trefferliste, „schrift=<voller Name>“ wählt – oder gleich erzeuger.setzen {parameter: {schrift}}; eigene Datei mit „datei=/pfad/zur/schrift.ttf“ (+ „index=n“ in Sammlungen)",
  ],
  hinweise: [
    "Gruppen: art=erhaben|graviert, ausrichtung=links|mitte|rechts, schrift=<Name aus der Trefferliste>",
    tr("Felder: kursiv (°), laufweite (mm), zeilenabstand (×), sockel (mm, 0 = ohne; graviert: 0 = Tiefe + 2), rand (mm), fase (mm, 0 = ohne); variable Schriften: wght, wdth, opsz, slnt, ital (0 = Standard der Schrift), achsen=„GRAD=50“"),
    tr("Mit genau einer gewählten ebenen Fläche (auswahl {teile: [{objekt, art: \"flaeche\", filter}]}) wird der Text auf diese Fläche gesetzt (erhaben) bzw. hineingraviert – der Körper wird flach; dazu drehung (°)"),
    tr("Ergebnis frei: ein Körper „Text „…““ mittig auf dem Boden (z = 0); später ändern mit erzeuger.setzen {id, parameter}"),
    tr("Fehlt die Schrift, scheitert „fertig“ mit „Schrift … ist hier nicht installiert“ – Schriftnamen sind je Rechner verschieden"),
  ],
  beispiele: [
    { antworten: ["text=FORMWERK", "10 2", "fertig"], ergebnis: tr("Schild „FORMWERK“, Versalhöhe 10 mm, 2 mm erhaben, Standardschrift"), erwartet: { neu: 1 } },
    { antworten: ["text=Hallo\\nWelt", "art=graviert", "8 1", "rand=4", "fertig"], ergebnis: tr("Platte mit zweizeiliger Gravur 1 mm tief, Sockel automatisch 3 mm"), erwartet: { neu: 1 } },
    {
      aufbau: [{ id: "koerper.quader", antworten: ["@0,0,0", "60 30", "6"], auswaehlen: true }],
      teile: { art: "flaeche", filter: { extrem: "oben" } },
      antworten: ["text=OK", "art=graviert", "12 1", "fertig"],
      ergebnis: tr("„OK“ 1 mm tief in die Oberseite eines Quaders 60 × 30 × 6 graviert (Quader wird flach)"),
      erwartet: { geaendert: 1 },
    },
  ],
};

export const TEXT: ErzeugerDef<TextParameter, TextPlan> = {
  art: TEXT_ART,
  version: 1,
  befehl: TEXT_BEFEHL,
  name: tr("Text"),
  schema: TextSchema,
  vorgaben: textVorgaben,
  plan: (p) => textPlan(p),
  bauen: textBauen,
  fragen: (p) => textFragen(p),
};

// ── Auf Fläche ──────────────────────────────────────────────────────────────────────────────────────────

type Koerper = Extract<SzObjekt, { art: "koerper" }>;

/** Bezugsebene auf einer ebenen Fläche (körperlokal): Ursprung im Flächenschwerpunkt, x = Welt-oben × Normale (Welt). */
export function flaechenEbene(f: Pick<FlaechenInfo, "mitte" | "ebene">, platzierung: Matrix4, drehung = 0): Ebene {
  if (!f.ebene) throw new TextFehler(tr("Text geht nur auf ebene Flächen"));
  const n = einheit(f.ebene.normale);
  const nW = einheit(richtungAnwenden(platzierung, n));
  let xW = kreuz([0, 0, 1], nW);
  if (laenge(xW) < 1e-6) xW = [1, 0, 0]; // waagrechte Fläche: x längs Welt-X (unten gespiegelt richtig: von unten lesbar)
  let x = richtungAnwenden(invers(platzierung), xW);
  x = einheit(minus(x, mal(n, punkt(x, n))));
  if (drehung) {
    const w = (drehung * Math.PI) / 180, y = kreuz(n, x);
    x = einheit(plus(mal(x, Math.cos(w)), mal(y, Math.sin(w))));
  }
  return { ursprung: f.mitte, normale: n, xRichtung: x };
}

// Ragt der Text (Ecken seines Rechtecks in der Ebene) aus dem Hüllquader des Körpers? (grobe, schnelle Prüfung)
function ueberstehend(kontur: Kontur2D, e: Ebene, i: { min: number[]; max: number[] }): boolean {
  const g = grenzen(kontur);
  if (!g) return false;
  const tol = 1e-3;
  for (const u of [g.min[0], g.max[0]])
    for (const v of [g.min[1], g.max[1]]) {
      const p = plus(plus(e.ursprung, mal(e.xRichtung, u)), mal(kreuz(e.normale, e.xRichtung), v));
      if (p.some((x, k) => x < i.min[k] - tol || x > i.max[k] + tol)) return true;
    }
  return false;
}

interface FlaechenStand {
  p: TextParameter;
  plan: TextPlan;
}
interface FlaechenBau {
  handle: Handle;
  historien: TagHistorie[];
  info: InfoZeile[];
  hinweise: string[];
}

const istAbbruch = (e: unknown, k: Kontext) => k.signal.aborted || e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen";
const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Text auf eine ebene Fläche eines Körpers (erhaben aufsetzen bzw. gravieren) – EIN Schritt, der Körper wird flach. */
export async function textAufFlaeche(k: Kontext, wahl: { objekt: string; tag: Tag }): Promise<void> {
  const z0 = k.zustand();
  const o = z0.szene.objekte.get(wahl.objekt);
  if (o?.art !== "koerper") {
    meldung.value = { text: tr("Text auf Fläche: die gewählte Fläche gehört zu keinem Körper"), art: "info" };
    return;
  }
  const ziel: Koerper = o;
  const ae = aehnlichkeit(ziel.platzierung);
  if (!ae || ae.gespiegelt) {
    meldung.value = { text: tr`„${ziel.name}“ ist gespiegelt oder verzerrt platziert – erst einbacken, dann Text`, art: "info" };
    return;
  }
  const info = await k.kern.anfrage("info", { handle: ziel.handle }, { signal: k.signal });
  const fl = info.flaechen.find((f) => f.tag === wahl.tag);
  if (!fl?.ebene) {
    meldung.value = { text: tr("Text geht nur auf ebene Flächen – eine ebene Fläche wählen"), art: "info" };
    return;
  }
  let p = startParameter(TEXT as unknown as BeliebigerErzeuger) as TextParameter;
  const planF = (q: TextParameter) => textPlan(q, { flaeche: true });
  let st: FlaechenStand | null = null;
  let grund: string | null = null;
  {
    const r = planF(p);
    if (r.ok) st = { p, plan: r.plan };
    else grund = r.fehler;
  }
  const bauen = async (s: FlaechenStand): Promise<FlaechenBau> => {
    const mein: Handle[] = [];
    const belegen = (h: Handle) => {
      mein.push(h);
      k.belegen(h);
    };
    try {
      const g = await textGeometrie(s.plan, { flaeche: true, massstab: ae.s });
      const ebene = flaechenEbene(fl, ziel.platzierung, s.p.drehung);
      const hinweise = [...g.hinweise]; // g liegt im Zwischenspeicher – nicht verändern
      const zeilen = geometrieInfo(g);
      if (ueberstehend(g.kontur, ebene, info)) {
        hinweise.push(tr("Text ragt über den Körper hinaus – kleiner wählen oder drehen"));
        zeilen.push({ name: tr("Lage"), wert: tr("Text ragt über den Körper hinaus") });
      }
      const b = await textKoerperBauen(k.kern, { kontur: g.kontur, ebene, art: s.p.art, tiefe: s.p.tiefe / ae.s, fase: s.p.fase / ae.s, ziel: ziel.handle }, { signal: k.signal, belegen });
      void verdraengtFreigeben(k, b.zwischen);
      return { handle: b.handle, historien: b.historien, info: zeilen, hinweise };
    } catch (e) {
      void verdraengtFreigeben(k, mein);
      throw e;
    }
  };
  const v = new Vorschau<FlaechenStand, FlaechenBau>(bauen, (b) => void verdraengtFreigeben(k, [b.handle]));
  let bauInfo: InfoZeile[] = [];
  let bauFehler: string | null = null;
  const zeigen = (b: FlaechenBau | null) => {
    vorschauKoerper.value = b?.handle ?? null;
    vorschauMatrix.value = b ? ziel.platzierung : null;
    vorschauErsetzt.value = b ? ziel.id : null;
  };
  v.onAenderung = (s) => {
    zeigen(s.ergebnis);
    bauInfo = s.ergebnis?.info ?? [];
    bauFehler = s.fehler && !s.veraltet && !k.signal.aborted ? s.fehler.message : null;
  };
  k.amEnde(() => {
    v.verwerfen();
    zeigen(null);
  });
  let gesetzt: FlaechenStand | null = null;
  for (;;) {
    if (st && st !== gesetzt) v.setze((gesetzt = st));
    const roh = textFragen(p, { flaeche: true });
    const f = fragenMitWerten(roh, p);
    // Satz sofort, wenn die Schrift schon offen ist (sonst kommt die Info mit dem Bau)
    let vorab: InfoZeile[] | null = null;
    if (st && !bauInfo.length) {
      try {
        const g = textGeometrieSofort(st.plan, { flaeche: true, massstab: ae.s });
        vorab = g ? geometrieInfo(g) : null;
      } catch (e) {
        vorab = [{ name: tr("Text"), wert: fehlerText(e) }];
      }
    }
    const zeilen: InfoZeile[] = [{ name: tr("Ziel"), wert: tr`„${ziel.name}“, ebene Fläche ${mm(fl.flaeche)} mm²` }, ...(f.info ?? []), ...(vorab ?? bauInfo)];
    if (bauFehler) zeilen.push({ name: tr("Vorschau"), wert: bauFehler });
    const a = await k.frage({ hinweis: f.hinweis ?? tr("Text auf Fläche – Enter übernimmt"), punkt: false, felder: f.felder, ...(f.gruppen && { gruppen: f.gruppen }), fertigErlaubt: true, info: zeilen, ...(grund && { abgelehnt: { grund } }) });
    grund = null;
    if (a.art === "fertig") {
      if (!st) {
        k.ablehnen(tr("Mit diesen Werten geht es nicht – erst ein Feld ändern"));
        continue;
      }
      let b: FlaechenBau;
      try {
        await v.untaetig();
        b = v.passtZu(st) ? v.uebernehmen()! : await bauen(st);
      } catch (e) {
        if (istAbbruch(e, k)) throw e;
        k.ablehnen(tr`Text ging nicht: ${fehlerText(e)}`);
        continue;
      }
      const z = k.zustand();
      if (z.szene.objekte.get(ziel.id) !== ziel) {
        void verdraengtFreigeben(k, [b.handle]);
        k.ablehnen(tr("Der Körper wurde inzwischen geändert – Text neu starten"));
        return;
      }
      const ersetzt = geometrieErsetzen(z.szene, ziel.id, { handle: b.handle, historien: b.historien });
      const hinweise = [...b.hinweise, ...ersetzt.hinweise];
      if (ziel.erzeuger || ziel.merkmale?.length) hinweise.push(tr`„${ziel.name}“ ist jetzt flach – seine Parameter entfallen`);
      uebernehmenMitHinweisen(k, tr`Text ${st.p.art}`, { szene: ersetzt.szene, auswahl: { objekte: [ziel.id], teile: [] } }, hinweise);
      if (k.quelle === "nutzer") {
        try {
          vorgabenMerken(TEXT_BEFEHL, st.p);
        } catch {
          /* ungültige Befehls-Id */
        }
      }
      return;
    }
    const r = antwortAnwenden(TEXT as unknown as BeliebigerErzeuger, roh, p, a);
    if (!r.ok) {
      k.ablehnen(r.grund);
      continue;
    }
    const neu = planF(r.p as TextParameter);
    if (!neu.ok) {
      k.ablehnen(neu.feld ? `${neu.feld}: ${neu.fehler}` : neu.fehler);
      continue;
    }
    p = r.p as TextParameter;
    st = { p, plan: neu.plan };
    bauInfo = [];
    bauFehler = null;
  }
}

// Genau eine Fläche gewählt (und höchstens ihr Körper als Objekt)?
function gewaehlteFlaeche(k: Kontext): { objekt: string; tag: Tag } | null {
  const a = k.zustand().auswahl;
  if (a.teile.length !== 1 || a.teile[0].art !== "flaeche") return null;
  const t = a.teile[0];
  if (a.objekte.some((id) => id !== t.objekt)) return null;
  return { objekt: t.objekt, tag: t.tag };
}

// Die Schrift, mit der der Lauf startet, schon öffnen – dann zeigt die erste Frage Satz und Machbarkeit
async function vorladen(k: Kontext, flaeche: boolean): Promise<void> {
  try {
    const z = k.zustand();
    const ids = z.auswahl.objekte;
    const o = !flaeche && ids.length === 1 ? z.szene.objekte.get(ids[0]) : undefined;
    const roh = o?.art === "koerper" && o.erzeuger?.art === TEXT_ART ? o.erzeuger.parameter : startParameter(TEXT as unknown as BeliebigerErzeuger);
    const p = TextSchema.safeParse(roh);
    if (!p.success) return;
    const r = textPlan(p.data, { flaeche });
    if (r.ok) await textGeometrie(r.plan, { flaeche });
  } catch {
    /* Fehler zeigt der Lauf selbst */
  }
}

// Ausführung: Schriftliste neu einlesen (neu installierte Schriften ohne Neustart), dann Fläche oder Erzeuger
export function textAusfuehrung() {
  const lauf = erzeugerAusfuehrung(TEXT as unknown as BeliebigerErzeuger);
  return async (k: Kontext): Promise<void> => {
    await schriftenEinlesen();
    const flaeche = k.parameter === undefined ? gewaehlteFlaeche(k) : null;
    await vorladen(k, flaeche !== null);
    if (flaeche) return textAufFlaeche(k, flaeche);
    return lauf(k);
  };
}

// ── Anmelden ────────────────────────────────────────────────────────────────────────────────────────────

let angemeldet = false;
// Einmal nach katalogAnmelden (der Katalog-Eintrag TEXT_KATALOG muss stehen): Erzeuger ins Register,
// Ausführung und Skript-Hilfe an den Befehl
export function textAnmelden(): void {
  if (angemeldet) return;
  if (!befehl(TEXT_BEFEHL)) throw new Error(tr`Befehl ${TEXT_BEFEHL} fehlt im Katalog (befehle/katalog.ts)`);
  angemeldet = true;
  if (!erzeugerDef(TEXT_ART)) erzeugerAnmelden(TEXT);
  ausfuehrungSetzen(TEXT_BEFEHL, textAusfuehrung());
  skriptSetzen(TEXT_BEFEHL, TEXT_SKRIPT);
}
