// Stempel-Maker – Erzeuger „stempel“ über den Erzeuger-Rahmen (Befehl erzeuger.stempel, Gruppe „Erzeuger“, Suche „Stempel“;
// Parameter ändern mit Umschalt+E). Logik und Maße: stempel.ts. Hier: Motiv laden (Schrift, Bild, SVG), Plan mit
// Prüfung in der Info, Bau über den Teil-Cache, Fragen fürs Panel.
// Dateien: Bilder und SVG lesen über plattform.dateiLesen (Desktop) – in Tests über stempelHaken –, außerhalb eines
// Laufs des Nutzers nur selbst gewählte (gewaehlt.ts, siehe lesen). Ein gelesenes Motiv bleibt je Pfad für die Sitzung
// zwischengespeichert (Regler ändern dekodiert nicht neu); eine geänderte Datei liest erst ein neuer Pfad oder ein
// Neustart. „testbild:schachbrett|graukeil|verlauf“ nimmt die eingebauten Bilder des Reliefs (Proben, Skript-Beispiele).

import { zustand } from "../app/zustand.ts";
import { aktiv, type Feld, type InfoZeile, type Kontext, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl } from "../befehle/register.ts";
import { erzeugerAusfuehrung, startParameter } from "../erzeuger/ablauf.ts";
import { erzeugerAnmelden, erzeugerDef } from "../erzeuger/registry.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef, Fragen, PlanErgebnis } from "../erzeuger/typen.ts";
import type { Kontur2D } from "../geometrie/kontur2d.ts";
import { FESTE_GRENZEN } from "../geometrie/machbarkeit.ts";
import type { KernV2 } from "../kern2/protokoll.ts";
import { type GewaehlteDatei, plattform } from "../plattform.ts";
import { bildDekodieren, testbild } from "../relief/bild.ts";
import { BILD_ENDUNGEN, type Graubild, type TestbildId, TESTBILDER } from "../relief/stand.ts";
import { schriftAufloesen, schriftenBericht, schriftenEinlesen } from "../text/schriften.ts";
import { standardSchrift, textGeometrie, textGeometrieSofort, type TextPlan, textVorgaben, trefferOptionen } from "../text/text.ts";
import { MAX_ZEICHEN, zeilenTeilen } from "../text/textkontur.ts";
import { EINS } from "../werkzeuge/mathe.ts";
import { aufBreite, bildUmriss, GRIFFE, MAX_PUNKTE, SPALT_MIN, STEG_MIN, stempelBauen, StempelFehler, stempelGeometrie, type StempelGeometrie, type StempelParameter, stempelPruefen, type StempelPruefung, StempelSchema, stempelVorgaben, svgUmriss, TESTBILD } from "./stempel.ts";
import { STEMPEL_ART, STEMPEL_BEFEHL, STEMPEL_KATALOG } from "./eintrag.ts";
import { gewaehltMerken, selbstGewaehlt } from "./gewaehlt.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const SVG_ENDUNGEN: readonly string[] = [".svg"];
export { STEMPEL_ART, STEMPEL_BEFEHL, STEMPEL_KATALOG };

// ── Dateien (Test-Haken wie reliefHaken) ───────────────────────────────────────────────────────────────────

export const stempelHaken: {
  lesen?: (pfad: string, endungen: readonly string[]) => Promise<GewaehlteDatei>;
  dekodieren?: (d: GewaehlteDatei) => Promise<Graubild>;
} = {};
const ohneFenster = () => typeof window === "undefined" || typeof document === "undefined";
// Dateien nur auf Wunsch des Nutzers: Bild und SVG liest der Stempel in einem Lauf des Nutzers – er hat den Pfad getippt,
// über „Wählen …“ genommen oder bearbeitet sein Teil, der Pfad steht im Panel. Formwerk merkt sich solche Pfade auf
// diesem Rechner (gewaehlt.ts, nie im Projekt). Ein Lauf der Fernsteuerung – so spielt Formwerk auch Rezepte ab, die
// eigenen nach einem Neustart wie eines aus einer fremden Datei, auch wenn der Nutzer das Abspielen selbst auslöst – liest
// nur gemerkte Pfade; sonst holte ein fremdes Rezept ein Bild von der Platte als Geometrie in die Szene. Die Ablehnung
// nennt den vollen Pfad und den Weg zur Freigabe. Eingebaute Testbilder brauchen keine Datei. (Gelesenes bleibt je Pfad
// für die Sitzung im Zwischenspeicher, siehe unten.)
async function lesen(pfad: string, endungen: readonly string[], feld: "bild" | "kontur"): Promise<GewaehlteDatei> {
  if (aktiv.peek()?.quelle !== "nutzer" && !selbstGewaehlt(pfad)) throw new StempelFehler(nichtGewaehlt(pfad, feld), feld);
  const d = await dateiHolen(pfad, endungen);
  // Dauerhaft gemerkt wird nur, was der Nutzer selbst gewählt hat. Ein Pfad, der unverändert aus den Parametern des
  // gewählten Stempel-Teils kommt (fremdes Projekt), wird in seinem Lauf zwar gelesen, aber nicht freigegeben.
  if (!ausTeilParametern(pfad)) gewaehltMerken(pfad);
  return d;
}
function ausTeilParametern(pfad: string): boolean {
  const z = zustand.peek();
  const ids = z.auswahl.objekte;
  const o = ids.length === 1 ? z.szene.objekte.get(ids[0]) : undefined;
  if (o?.art !== "koerper" || o.erzeuger?.art !== STEMPEL_ART) return false;
  const p = o.erzeuger.parameter as { bild?: unknown; kontur?: unknown };
  return [p.bild, p.kontur].some((v) => typeof v === "string" && v.trim() === pfad);
}
// Voller Pfad (gemerkt wird er Zeichen für Zeichen, der Name allein hilft nicht weiter) und der Weg dorthin – im
// Rezept-Panel gibt es weder Stempel noch „Wählen …“
function nichtGewaehlt(pfad: string, feld: "bild" | "kontur"): string {
  const [was, motiv, name] = feld === "bild" ? [tr("Bilder"), tr("Bild"), tr("Bild")] : [tr("SVG-Dateien"), tr("Kontur"), tr("SVG-Datei")];
  return tr`„${pfad}“ nicht gelesen: ${was} liest der Stempel in Rezepten und per Fernsteuerung nur, wenn du sie einmal selbst gewählt hast. So geht es: Stempel öffnen (Befehlssuche „Stempel“), Motiv „${motiv}“, bei „${name}“ auf „Wählen …“ und diese Datei nehmen – danach merkt Formwerk sie sich auf diesem Rechner${feld === "bild" ? tr`; ${TESTBILD}schachbrett geht immer` : ""}`;
}
async function dateiHolen(pfad: string, endungen: readonly string[]): Promise<GewaehlteDatei> {
  if (stempelHaken.lesen) return stempelHaken.lesen(pfad, endungen);
  if (ohneFenster()) throw new StempelFehler(tr("Ohne Oberfläche lassen sich keine Dateien lesen – testbild:schachbrett geht immer"));
  try {
    return await plattform.dateiLesen(pfad, endungen);
  } catch (e) {
    // „Error invoking remote method 'datei-lesen': FernFehler: …“ → nur der Grund
    throw new StempelFehler((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*':\s*/, "").replace(/^\w*(Error|Fehler):\s*/, ""));
  }
}

const bilder = new Map<string, Graubild>();
const svgs = new Map<string, string>();
const endung = (pfad: string) => /\.[^./\\]+$/.exec(pfad.toLowerCase())?.[0] ?? "";
const dateiname = (pfad: string) => pfad.split(/[\\/]/).pop() ?? pfad;

function testbildId(pfad: string): TestbildId | null {
  if (!pfad.startsWith(TESTBILD)) return null;
  const id = pfad.slice(TESTBILD.length) as TestbildId;
  if (!TESTBILDER.includes(id)) throw new StempelFehler(tr`Testbild „${id}“ gibt es nicht – ${TESTBILDER.map((t) => TESTBILD + t).join(", ")}`, "bild");
  return id;
}
function bildSofort(pfad: string): Graubild | null {
  const t = testbildId(pfad);
  if (t) return testbild(t);
  return bilder.get(pfad) ?? null;
}
async function bildLaden(pfad: string): Promise<Graubild> {
  const da = bildSofort(pfad);
  if (da) return da;
  const d = await lesen(pfad, BILD_ENDUNGEN, "bild");
  const g = stempelHaken.dekodieren ? await stempelHaken.dekodieren(d) : await bildDekodieren(d.daten, d.name, d.pfad || undefined);
  bilder.set(pfad, g);
  while (bilder.size > 6) bilder.delete(bilder.keys().next().value!);
  return g;
}
async function svgLaden(pfad: string): Promise<string> {
  const da = svgs.get(pfad);
  if (da !== undefined) return da;
  const d = await lesen(pfad, SVG_ENDUNGEN, "kontur");
  const text = new TextDecoder().decode(d.daten);
  svgs.set(pfad, text);
  while (svgs.size > 12) svgs.delete(svgs.keys().next().value!);
  return text;
}

// ── Motiv ──────────────────────────────────────────────────────────────────────────────────────────────────

interface Motiv {
  kontur: Kontur2D; // lesbar
  name: string; // fürs Teil
  info: InfoZeile[];
  hinweise: string[];
}
const mm = (v: number) => Number(v.toFixed(3)).toLocaleString(gebiet());
const kurz = (t: string, n = 24) => {
  const z = zeilenTeilen(t).filter((x) => x.trim()).join(" ");
  return [...z].length > n ? `${[...z].slice(0, n - 1).join("")}…` : z;
};
const motivSchluessel = (p: StempelParameter) =>
  JSON.stringify(p.quelle === "text" ? ["t", p.text, p.schrift, p.hoehe] : p.quelle === "bild" ? ["b", p.bild, p.breite, p.schwelle, p.invertieren, p.glaetten, p.aufloesung] : ["k", p.kontur, p.breite]);

function textPlanVon(p: StempelParameter): TextPlan {
  return { p: { ...textVorgaben(), text: p.text, schrift: p.schrift, hoehe: p.hoehe, art: "erhaben", sockel: 0 }, sockel: 0, achsen: {}, profil: FESTE_GRENZEN, vorab: "nichts" };
}
function ausBild(p: StempelParameter, g: Graubild): Motiv {
  const u = bildUmriss(g, { breite: p.breite, schwelle: p.schwelle, invertieren: p.invertieren, glaetten: p.glaetten, aufloesung: p.aufloesung });
  if (!u.kontur.length) throw new StempelFehler(tr`Im Bild ist bei Schwelle ${mm(p.schwelle)} nichts ${p.invertieren ? "hell" : "dunkel"} genug – Schwelle ändern oder invertieren`, "schwelle");
  const info: InfoZeile[] = [{ name: tr("Bild"), wert: tr`${g.name} · ${g.breite} × ${g.hoehe} px → Raster ${u.px} × ${u.py} (${mm(u.pixel)} mm je Pixel)${u.kruemel ? tr` · ${u.kruemel} Krümel entfernt` : ""}` }];
  return { kontur: u.kontur, name: dateiname(g.name), info, hinweise: [] };
}
function ausSvg(p: StempelParameter, text: string): Motiv {
  const r = svgUmriss(text, dateiname(p.kontur));
  const kontur = aufBreite(r.kontur, p.breite);
  const info: InfoZeile[] = [{ name: tr("Kontur"), wert: tr`${dateiname(p.kontur)} · ${r.kontur.length} Teil${r.kontur.length === 1 ? "" : "e"}${r.offen ? tr` · ${r.offen} offene Linie${r.offen === 1 ? "" : "n"} ignoriert` : ""}` }];
  return { kontur, name: dateiname(p.kontur), info, hinweise: r.warnungen.map((w) => tr`Kontur: ${w}`) };
}

const motive = new Map<string, Motiv>();
function merken(k: string, m: Motiv): Motiv {
  motive.set(k, m);
  while (motive.size > 12) motive.delete(motive.keys().next().value!);
  return m;
}
/** Motiv ohne Laden: aus dem Zwischenspeicher, einer schon geöffneten Schrift, einem Testbild – sonst null. */
function motivSofort(p: StempelParameter): Motiv | null {
  const k = motivSchluessel(p);
  const da = motive.get(k);
  if (da) return da;
  if (p.quelle === "text") {
    const g = textGeometrieSofort(textPlanVon(p));
    return g && merken(k, { kontur: g.kontur, name: kurz(p.text), info: g.info, hinweise: g.hinweise });
  }
  if (p.quelle === "bild") {
    if (!p.bild.trim()) return null;
    const g = bildSofort(p.bild.trim());
    return g && merken(k, ausBild(p, g));
  }
  const t = svgs.get(p.kontur.trim());
  return t === undefined ? null : merken(k, ausSvg(p, t));
}
const BILD_FEHLT = tr`Bild angeben: Pfad (${BILD_ENDUNGEN.join(", ")}) oder ${TESTBILD}schachbrett`;
const KONTUR_FEHLT = tr("Kontur angeben: Pfad einer SVG-Datei");
const SCHRIFT_FEHLT = tr("Schrift wählen (Suche) – oder Motiv Bild/Kontur");
async function motivLaden(p: StempelParameter): Promise<Motiv> {
  if (p.quelle === "bild" && !p.bild.trim()) throw new StempelFehler(BILD_FEHLT, "bild");
  if (p.quelle === "kontur" && !p.kontur.trim()) throw new StempelFehler(KONTUR_FEHLT, "kontur");
  if (p.quelle === "text" && !p.schrift.trim()) throw new StempelFehler(SCHRIFT_FEHLT, "schrift");
  const m = motivSofort(p);
  if (m) return m;
  const k = motivSchluessel(p);
  if (p.quelle === "text") {
    const g = await textGeometrie(textPlanVon(p), { pruefen: false });
    return merken(k, { kontur: g.kontur, name: kurz(p.text), info: g.info, hinweise: g.hinweise });
  }
  if (p.quelle === "bild") return merken(k, ausBild(p, await bildLaden(p.bild.trim())));
  return merken(k, ausSvg(p, await svgLaden(p.kontur.trim())));
}

// ── Plan ───────────────────────────────────────────────────────────────────────────────────────────────────

interface Stand {
  motiv: Motiv;
  geo: StempelGeometrie;
  pruefung: StempelPruefung;
  info: InfoZeile[];
  hinweise: string[];
}
export interface StempelPlan {
  p: StempelParameter;
  stand: Stand | null; // null: Motiv noch nicht geladen (der Bau lädt es)
}

const pruefungen = new Map<string, StempelPruefung>();
function standRechnen(p: StempelParameter, motiv: Motiv): Stand {
  const punkte = motiv.kontur.reduce((s, t) => s + t.aussen.length + t.loecher.reduce((l, r) => l + r.length, 0), 0);
  if (punkte > MAX_PUNKTE) throw new StempelFehler(tr`Das Motiv hat ${punkte.toLocaleString(gebiet())} Umrisspunkte (höchstens ${MAX_PUNKTE.toLocaleString(gebiet())}) – Auflösung senken oder glätten`, p.quelle === "bild" ? "aufloesung" : p.quelle);
  const geo = stempelGeometrie(motiv.kontur, p, p.quelle === "text" ? "text" : p.quelle);
  // Plattenkontur statt einzelner Felder: Eckradius, Form und Rand ändern sie alle
  const k = JSON.stringify([motivSchluessel(p), geo.platte.kontur, p.minSteg, p.minSpalt]);
  let pruefung = pruefungen.get(k);
  if (!pruefung) {
    pruefung = stempelPruefen(geo.motiv, geo.platte.kontur, p);
    pruefungen.set(k, pruefung);
    while (pruefungen.size > 12) pruefungen.delete(pruefungen.keys().next().value!);
  }
  return { motiv, geo, pruefung, info: [...motiv.info, ...geo.info, ...pruefung.info], hinweise: [...motiv.hinweise, ...geo.hinweise, ...pruefung.hinweise] };
}
const fehlerVon = (e: unknown, feld?: string): { ok: false; fehler: string; feld?: string } => {
  const f = (e as { feld?: string } | null)?.feld;
  return { ok: false, fehler: e instanceof Error ? e.message : String(e), feld: f ?? feld };
};

export function stempelPlan(roh: StempelParameter): PlanErgebnis<StempelPlan> {
  const r = StempelSchema.safeParse(roh);
  if (!r.success) return { ok: false, fehler: r.error.issues[0].message, feld: String(r.error.issues[0].path[0]) };
  const p = r.data;
  if (p.quelle === "text") {
    if (!zeilenTeilen(p.text).some((z) => z.trim())) return { ok: false, fehler: tr("Text eingeben"), feld: "text" };
    if ([...p.text].length > MAX_ZEICHEN) return { ok: false, fehler: tr`Höchstens ${MAX_ZEICHEN} Zeichen`, feld: "text" };
    // Ohne Schrift (keine installiert, Fern ohne Vorwahl) geht der Befehl trotzdem auf: Umschalten auf Bild/Kontur
    if (!p.schrift.trim()) return { ok: true, plan: { p, stand: null }, info: [{ name: tr("Motiv"), wert: SCHRIFT_FEHLT }] };
    if (schriftenBericht() && !schriftAufloesen(p.schrift)) {
      void schriftenEinlesen();
      return { ok: false, fehler: tr`Schrift „${p.schrift}“ ist hier nicht installiert – eine andere wählen (Suche)`, feld: "schrift" };
    }
  } else if (p.quelle === "bild") {
    const b = p.bild.trim();
    // Leer ist erlaubt (Umschalten auf „Bild“ geht vor dem Pfad) – Vorschau und Enter sagen dann, was fehlt
    if (!b) return { ok: true, plan: { p, stand: null }, info: [{ name: tr("Motiv"), wert: BILD_FEHLT }] };
    if (!b.startsWith(TESTBILD) && !BILD_ENDUNGEN.includes(endung(b))) return { ok: false, fehler: tr`Bild: erlaubt sind ${BILD_ENDUNGEN.join(", ")}`, feld: "bild" };
  } else {
    const k = p.kontur.trim();
    if (!k) return { ok: true, plan: { p, stand: null }, info: [{ name: tr("Motiv"), wert: KONTUR_FEHLT }] };
    if (endung(k) !== ".svg") return { ok: false, fehler: tr("Kontur: nur SVG-Dateien (.svg)"), feld: "kontur" };
  }
  let motiv: Motiv | null;
  try {
    motiv = motivSofort(p);
  } catch (e) {
    // Motiv geht so nicht (Zeichen fehlen in der Schrift, Bild ohne dunkle Fläche …): nicht ablehnen – sonst ginge der
    // Befehl mit den Vorgaben gar nicht erst auf (Fern: „Vorauswahl abgelehnt“). Vorschau und Enter nennen den Grund.
    return { ok: true, plan: { p, stand: null }, info: [{ name: tr("Motiv"), wert: fehlerVon(e).fehler }] };
  }
  if (!motiv) return { ok: true, plan: { p, stand: null }, info: [{ name: tr("Motiv"), wert: p.quelle === "text" ? tr("Schrift wird geladen …") : tr("Datei wird beim ersten Bau gelesen …") }] };
  try {
    const stand = standRechnen(p, motiv);
    return { ok: true, plan: { p, stand }, info: stand.info };
  } catch (e) {
    const f = fehlerVon(e);
    // „Motiv leer“ meldet die Logik an „quelle“ – gemeint ist das Feld der jeweiligen Quelle
    return f.feld === "quelle" ? { ...f, feld: p.quelle === "bild" ? "schwelle" : p.quelle } : f;
  }
}

// ── Bau ────────────────────────────────────────────────────────────────────────────────────────────────────

export async function stempelErzeugen(kern: KernV2, plan: StempelPlan, o: BauOptionen): Promise<BauErgebnis> {
  const p = plan.p;
  const st = plan.stand ?? standRechnen(p, await motivLaden(p));
  const masse = [p.relief, p.platte, p.rand, p.form, p.ecke, p.griff, p.griffDurchmesser, p.griffHoehe];
  const handle = await o.cache.teil(`stempel|${motivSchluessel(p)}|${JSON.stringify(masse)}`, (h) => stempelBauen(kern, st.geo, { signal: h.signal ?? o.signal, belegen: h.belegen }));
  const g = st.geo;
  return {
    daten: { breite: g.platte.breite, tiefe: g.platte.tiefe, hoehe: g.z.oben, volumen: g.volumen, pruefung: st.pruefung.stufe },
    teile: [{ rolle: "stempel", name: tr`Stempel „${st.motiv.name}“`, handle, anordnung: EINS, druckOben: [0, 0, 1], druckbar: true }],
    info: plan.stand ? [] : st.info,
    hinweise: st.hinweise,
  };
}

// ── Fragen ─────────────────────────────────────────────────────────────────────────────────────────────────

const MOTIV = tr("Motiv");
const PLATTE = tr("Platte");
const GRIFF = tr("Griff");
const PRUEFUNG = tr("Prüfung");
const seite = (abschnitt: string, f: Feld): Feld => ({ ort: "seite", abschnitt, ...f });

export function stempelFragen(p: StempelParameter): Fragen {
  const felder: Feld[] = [];
  if (p.quelle === "text") {
    felder.push(
      { id: "text", name: tr("Text"), art: "text", platzhalter: tr("Text – neue Zeile mit \\n") },
      { id: "hoehe", name: tr("Schrifthöhe"), einheit: "mm", min: 1, max: 300, schritt: 0.5 },
    );
  } else felder.push({ id: "breite", name: p.quelle === "bild" ? tr("Bildbreite") : tr("Breite"), einheit: "mm", min: 1, max: 500, schritt: 1 });
  felder.push({ id: "relief", name: tr("Relief"), einheit: "mm", min: 0.1, max: 20, schritt: 0.1 });
  if (p.quelle === "text") felder.push(seite(MOTIV, { id: "suche", name: tr("Schrift suchen"), art: "text", platzhalter: tr("Name, z. B. dejavu bold") }));
  else if (p.quelle === "bild") {
    felder.push(
      seite(MOTIV, { id: "bild", name: tr("Bild"), art: "datei", platzhalter: tr`Pfad – oder ${TESTBILD}schachbrett`, dialog: { titel: tr("Bild für den Stempel wählen"), endungen: [...BILD_ENDUNGEN] } }),
      seite(MOTIV, { id: "schwelle", name: tr("Schwelle (dunkler wird Relief)"), art: "regler", min: 0.01, max: 0.99, schritt: 0.01 }),
      seite(MOTIV, { id: "invertieren", name: tr("Invertieren (hell wird Relief)"), art: "schalter" }),
      seite(MOTIV, { id: "glaetten", name: tr("Glätten"), art: "regler", einheit: "mm", min: 0, max: 2, schritt: 0.05 }),
      seite(MOTIV, { id: "aufloesung", name: tr("Auflösung (Pixel je mm)"), min: 1, max: 40, schritt: 1 }),
    );
  } else felder.push(seite(MOTIV, { id: "kontur", name: tr("SVG-Datei"), art: "datei", endungen: [...SVG_ENDUNGEN], platzhalter: tr("Pfad zur .svg"), dialog: { titel: tr("SVG-Kontur für den Stempel wählen"), endungen: [...SVG_ENDUNGEN] } }));
  felder.push(
    seite(PLATTE, { id: "platte", name: tr("Plattendicke"), einheit: "mm", min: 0.4, max: 50, schritt: 0.2 }),
    seite(PLATTE, { id: "rand", name: tr("Rand ums Motiv"), einheit: "mm", min: 0, max: 100, schritt: 0.5 }),
  );
  if (p.form === "rechteck") felder.push(seite(PLATTE, { id: "ecke", name: tr("Eckradius"), einheit: "mm", min: 0, max: 100, schritt: 0.5 }));
  if (p.griff === "knauf")
    felder.push(
      seite(GRIFF, { id: "griffDurchmesser", name: "Griff Ø", einheit: "mm", min: 4, max: 200, schritt: 1 }),
      seite(GRIFF, { id: "griffHoehe", name: tr("Griffhöhe"), einheit: "mm", min: 3, max: 300, schritt: 1 }),
    );
  felder.push(
    seite(PRUEFUNG, { id: "minSteg", name: tr("Feinster Strich"), einheit: "mm", min: 0, max: 10, schritt: 0.05, startwert: STEG_MIN }),
    seite(PRUEFUNG, { id: "minSpalt", name: tr("Engster Spalt"), einheit: "mm", min: 0, max: 10, schritt: 0.05, startwert: SPALT_MIN }),
  );
  const gruppen: WahlGruppe[] = [
    { id: "quelle", name: tr("Motiv"), taste: "q", optionen: [{ wert: "text", name: tr("Text"), hinweis: tr("Text mit einer installierten Schrift") }, { wert: "bild", name: tr("Bild"), hinweis: tr("PNG/JPG/WebP – dunkle Flächen werden Relief") }, { wert: "kontur", name: tr("Kontur"), hinweis: tr("SVG-Datei mit geschlossenen Formen") }] },
    { id: "form", name: tr("Plattenform"), ort: "seite", abschnitt: PLATTE, optionen: [{ wert: "rechteck", name: tr("Rechteck") }, { wert: "rund", name: tr("rund") }] },
    { id: "griff", name: tr("Griff"), ort: "seite", abschnitt: GRIFF, optionen: GRIFFE.map((g) => ({ wert: g, name: g === "knauf" ? tr("Knauf") : "ohne", hinweis: g === "knauf" ? tr("Stiel mit 45°-Kragen, Druck mit Griff nach unten") : tr("flache Platte, z. B. auf einen Holzklotz kleben") })) },
  ];
  if (p.quelle === "text") gruppen.push({ id: "schrift", name: tr("Schrift"), ort: "seite", abschnitt: MOTIV, kompakt: true, optionen: trefferOptionen({ ...textVorgaben(), suche: p.suche, schrift: p.schrift }) });
  return {
    hinweis: tr("Stempel – Motiv wählen, Enter übernimmt; die Oberseite steht gespiegelt, damit der Abdruck richtig liest"),
    felder, gruppen,
    info: [{ name: tr("Grenzen"), wert: tr`Strich ≥ ${mm(p.minSteg)} mm, Spalt ≥ ${mm(p.minSpalt)} mm (◇ 2 × Linie 0,45)` }],
  };
}

export const STEMPEL: ErzeugerDef<StempelParameter, StempelPlan> = {
  art: STEMPEL_ART, version: 1, befehl: STEMPEL_BEFEHL, name: tr("Stempel"), schema: StempelSchema, mehrteilVorschau: true,
  vorgaben: () => stempelVorgaben(standardSchrift()),
  plan: stempelPlan, bauen: stempelErzeugen, fragen: stempelFragen,
};

// Ausführung: Schriftliste einlesen (sonst wäre die Startschrift leer) und das Startmotiv schon laden – dann zeigt die
// erste Frage Maße und Prüfung statt „wird geladen“
export function stempelAusfuehrung() {
  const lauf = erzeugerAusfuehrung(STEMPEL as unknown as BeliebigerErzeuger);
  return async (k: Kontext): Promise<void> => {
    try {
      if (!schriftenBericht()) await schriftenEinlesen();
      const z = k.zustand();
      const ids = z.auswahl.objekte;
      const o = ids.length === 1 ? z.szene.objekte.get(ids[0]) : undefined;
      const roh = o?.art === "koerper" && o.erzeuger?.art === STEMPEL_ART ? o.erzeuger.parameter : k.quelle === "fern" && k.vorgaben !== "zuletzt" ? STEMPEL.vorgaben() : startParameter(STEMPEL as unknown as BeliebigerErzeuger);
      const p = StempelSchema.safeParse(roh);
      if (p.success && stempelPlan(p.data).ok) await motivLaden(p.data);
    } catch {
      /* Fehler zeigt der Lauf selbst */
    }
    return lauf(k);
  };
}

export function stempelAnmelden(): void {
  if (!befehl(STEMPEL_BEFEHL)) throw new Error(tr`Befehl ${STEMPEL_BEFEHL} fehlt im Katalog (befehle/katalog.ts)`);
  if (!erzeugerDef(STEMPEL_ART)) erzeugerAnmelden(STEMPEL);
  ausfuehrungSetzen(STEMPEL_BEFEHL, stempelAusfuehrung());
}
