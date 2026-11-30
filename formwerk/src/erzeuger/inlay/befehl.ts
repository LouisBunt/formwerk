// Region → Merkmal-Tasche und farbiger Einleger. Der Einstieg des Erzeuger-Rahmens verteilt an diesen
// Merkmal-Lauf: ein Ziel wird aus seiner Basis gerechnet, keine versteckte Kopie/Gruppe.
// v2 (druckerfrei): Fuge je Seite als Wert (Sitz klemm/kleb/lose setzt 0,1/0,15/0,25), Tiefe und Überstand
// ungerundet; Drucker, Profile und Material von Tasche und Inlay entfallen, ebenso die Inlay-Spielreihe.
import { z } from "zod";
import { hilfslinien, regionenAktuell, stand as standZaehler, uebernehmen as zustandUebernehmen, vorschauErsetztListe, vorschauListe, zustand } from "../../api/app.ts";
import { ABSCHNITT_PASSUNG, type Befehl, type Feld, type Kontext, meldung, starten, Vorschau, type WahlGruppe } from "../../api/befehl.ts";
import { type Abmelden, registriere } from "../../api/plugin.ts";
import { type Merkmal, type MigrationsKontext, vorgabenMerken } from "../../api/daten.ts";
import { antwortAnwenden, bearbeitbar, erzeugerAusfuehrung, type ErzeugerDef, erzeugerLaufMerken, type Fragen, fragenMitWerten, kopplungAnwenden, merkmalBedienungAbmelden, merkmalBedienungAnmelden, nachjustierbar, type Parameter, platzierungPruefen, startParameter } from "../../api/erzeuger.ts";
import { alleRinge, flaeche as konturFlaeche, type Kontur2D, konturHochziehen, teil, vereinigen } from "../../api/geometrie.ts";
import { type Ebene, type Handle, type KernV2, type Matrix4, type Netz, sicherFreigeben, type Vec3, verdraengtFreigeben, type Werkzeug, werkzeugbauFuer } from "../../api/kern.ts";
import { alsBearbeitet, ankerAus, farbenNachfuehren, masseNachfuehren, type MerkmalArt, merkmalArt, merkmalArtAbmelden, merkmalArtAnmelden, merkmaleSperre, mitObjekt, neueId, ohneObjekte, rahmenGueltig, type Szene, type SzObjekt, tagsNachfuehren } from "../../api/szene.ts";
import { inlayParameterMigrieren, inlayPlan, konturAusSvg, RANDABSTAND, RESTBODEN_MIN, SITZ_SPALT, taschePasst, TIEFE_VORGABE, type InlayPlan } from "../../werkzeuge/inlay-plan.ts";
import { inlayBauen } from "../../werkzeuge/inlay-geometrie.ts";
import { regionKontur } from "../../werkzeuge/inlay-kontur.ts";
import { anwenden, aufEbene, aufEbeneProjizieren, ausEbene, ebenenY, einheit, EINS, invers, mal, matMal, minus, plus, punkt, richtungAnwenden } from "../../api/mathe.ts";
import { INLAY_SKRIPT } from "./skript.ts";
import { inGefuehrt } from "../../api/app.ts";
import { gebiet, tr as trs } from "../../api/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter („Region“), „Geführt“ sagt „gezeichnete Form“
// (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese
// Konstante nicht; die Beschreibung für „Geführt“ steht in befehle/alltag.ts.
const WERKSTATT_TEXTE = {
  keineWahl: trs("Regionen auf einer waagrechten Körperfläche wählen"),
  name: trs("Region"),
  nurGeschlossen: trs("Nur geschlossene Regionen als Quelle wählen"),
  eineFlaeche: trs("Alle Regionen müssen auf derselben Körperfläche liegen"),
  nichtAuf: (name: string) => trs`Region liegt nicht auf „${name}“ – Kurven auf eine waagrechte Fläche dieses Körpers zeichnen`,
  aufKeiner: trs("Region liegt auf keiner Körperfläche – Kurven auf die Fläche zeichnen"),
  neuPlatzieren: (name: string) => trs`Inlay neu platzieren: Regionen auf „${name}“ anklicken – nochmal klicken wählt ab, Enter beendet`,
  anklicken: trs("Regionen anklicken – nochmal klicken wählt ab, Enter beendet"),
  eineAnklicken: trs("Eine Region auf einer Körperfläche anklicken"),
  beschreibung: trs("Region auf einer waagrechten Körperfläche als Tasche und farbigen Einleger erzeugen oder ändern"),
} as const;


export const INLAY_BEFEHL = "koerper.inlay";
type Koerper = Extract<SzObjekt, { art: "koerper" }>;
export const INLAY_VERSION = 2;
const SCHEMA = z.object({
  tiefe: z.number().min(0).max(1000), ueberstand: z.number().min(-1000).max(5), spalt: z.number().min(0).max(.6),
  sitz: z.enum(["klemm", "kleb", "lose"]),
  farbe: z.string(), grund: z.string().default(""), merkmal: z.string().default(""),
});
export type InlayWerte = z.infer<typeof SCHEMA>;
export const INLAY_KOPPLUNG = { sitz: Object.fromEntries(Object.entries(SITZ_SPALT).map(([k, v]) => [k, { spalt: v }])) };
const FARBEN = [[trs("Weiß"), "#ffffff"], [trs("Schwarz"), "#202020"], [trs("Grau"), "#808080"], [trs("Rot"), "#cc2929"], [trs("Gelb"), "#f2cc30"], [trs("Gold"), "#c6a345"], [trs("Silber"), "#bfc3c7"], [trs("Blau"), "#2867bf"], [trs("Grün"), "#32964b"]] as const;
const mm = (x: number) => Number(x.toFixed(4)).toLocaleString(gebiet());
function vorgaben(): InlayWerte {
  return { grund: "", merkmal: "", tiefe: 0, ueberstand: 0, spalt: SITZ_SPALT.kleb, sitz: "kleb", farbe: FARBEN[0][1] };
}
function gruppe(id: string, name: string, optionen: readonly (readonly [string, string])[], wert: string): WahlGruppe {
  return { id, name, ort: "seite", kompakt: true, optionen: optionen.map(([wertO, nameO]) => ({ wert: wertO, name: nameO, an: wertO === wert })) };
}
export function inlayFragen(p: InlayWerte): Fragen {
  const felder: Feld[] = [
    { id: "tiefe", name: trs("Tiefe"), einheit: "mm", ...(p.tiefe > 0 ? { wert: p.tiefe } : { platzhalter: trs`auto ${mm(TIEFE_VORGABE)}` }), leer: 0, min: 0 },
    { id: "ueberstand", name: trs("Überstand"), einheit: "mm", wert: p.ueberstand, leer: 0 },
    { id: "spalt", name: trs("Spalt"), einheit: "mm", wert: p.spalt, min: 0, max: .6, startwert: SITZ_SPALT[p.sitz] },
    { id: "tiefe", name: trs("Taschentiefe"), ort: "seite", ...(p.tiefe > 0 ? { wert: p.tiefe } : { platzhalter: trs`auto ${mm(TIEFE_VORGABE)}` }), leer: 0, einheit: "mm", min: 0, max: 1000, schritt: .05 },
    { id: "ueberstand", name: trs("Überstand"), art: "regler", ort: "seite", wert: p.ueberstand, einheit: "mm", min: -5, max: 5, schritt: .05 },
    { id: "spalt", name: trs("Spalt je Seite"), einheit: "mm", wert: p.spalt, ort: "seite", abschnitt: ABSCHNITT_PASSUNG, min: 0, max: .6, schritt: .025, startwert: SITZ_SPALT[p.sitz] },
  ];
  return { felder, gruppen: [
    { ...gruppe("sitz", trs("Sitz"), [["klemm", trs("Klemm")], ["kleb", trs("Kleb")], ["lose", trs("Lose")]], p.sitz), taste: "p", abschnitt: ABSCHNITT_PASSUNG },
    gruppe("farbe", trs("Farbe"), FARBEN.map(([name, farbe]) => [farbe, name]), p.farbe),
  ] };
}

interface Quelle { ziel: Koerper; ebene: Ebene; flaeche: Kontur2D; kontur: Kontur2D; tag: number; merkmal?: Merkmal }
// Netz-Dreiecke unionieren: auch Flächen mit Löchern bleiben Löcher; Körper-/Regionslagen
// werden in dieselbe lokale Bezugsebene abgebildet, ohne Geometrie einzubacken.
function netzKontur(n: Netz, e: Ebene, transform: (p: Vec3) => Vec3, tag?: number): Kontur2D {
  const bereiche = tag === undefined ? [{ start: 0, anzahl: n.indizes.length }] : n.flaechen.filter(f => f.tag === tag);
  const dreiecke: Kontur2D[] = [];
  for (const b of bereiche) for (let i = b.start; i < b.start + b.anzahl; i += 3) {
    const ps = [0, 1, 2].map(j => { const k = 3 * n.indizes[i + j]; return aufEbene(e, transform([n.positionen[k], n.positionen[k + 1], n.positionen[k + 2]])); });
    dreiecke.push(teil(ps));
  }
  return vereinigen(...dreiecke);
}
const istRegion = (o: SzObjekt | undefined): o is Extract<SzObjekt, { art: "flaeche" }> => o?.art === "flaeche";
function gespeicherteQuelle(ziel: Koerper, m: Merkmal): Quelle {
  const o = m.orte[0];
  return { ziel, merkmal: m, tag: o.flaeche ?? 0, ebene: { ursprung: o.p, normale: o.achse, xRichtung: o.x }, kontur: konturAusSvg(String(m.parameter.konturSvg)), flaeche: JSON.parse(String(m.parameter.flaecheJson)) };
}
// `nur`: Neu platzieren eines verwaisten Merkmals – die Regionen müssen auf diesem Körper liegen (das Merkmal gehört ihm)
async function quelleFinden(k: Kontext, regionIds: string[], bearbeiten?: string, nur?: Koerper): Promise<Quelle> {
  const z = k.zustand();
  const bezug = bearbeiten ? z.szene.objekte.get(bearbeiten) : z.auswahl.objekte.length === 1 ? z.szene.objekte.get(z.auswahl.objekte[0]) : undefined;
  if (bezug?.art === "koerper") {
    if (bezug.gesperrt) throw new Error(trs("Der gewählte Körper ist gesperrt"));
    if (bezug.erzeuger?.art === "inlay") {
      const pruefung = bearbeitbar(bezug, "inlay");
      if (!pruefung.ok) throw new Error(pruefung.grund);
    }
    const grundId = bezug.erzeuger?.art === "inlay" ? String(bezug.erzeuger.parameter.grund) : bezug.id;
    const grund = z.szene.objekte.get(grundId);
    if (grund?.art !== "koerper" || !grund.basisHandle || !grund.merkmale?.some(m => m.art === "inlay-tasche")) throw new Error(trs("Grundkörper wurde direkt bearbeitet – Inlay ist jetzt ein normaler Körper"));
    const sperre = merkmaleSperre(grund) ?? platzierungPruefen(grund.platzierung);
    if (sperre) throw new Error(sperre.grund);
    if (grund.gesperrt) throw new Error(trs("Grundkörper ist gesperrt"));
    const m = grund.merkmale.find(m => m.art === "inlay-tasche" && (bezug.erzeuger?.art !== "inlay" || m.id === bezug.erzeuger.parameter.merkmal));
    if (!m) throw new Error(trs("Inlay-Merkmal ist nicht mehr vorhanden"));
    const q = gespeicherteQuelle(grund, m);
    if (m.verwaist) throw new Error(trs("Inlay-Merkmal ist verwaist – erst neu platzieren"));
    const inf = await k.kern.anfrage("info", { handle: grund.basisHandle }, { signal: k.signal });
    const f = inf.flaechen.find(f => f.tag === q.tag) ?? inf.flaechen.find(f => f.ebene && Math.abs(punkt(minus(f.ebene.ursprung, q.ebene.ursprung), q.ebene.normale)) <= 1e-4 && punkt(f.ebene.normale, q.ebene.normale) > .9999);
    if (!f) throw new Error(trs("Bezugsfläche nicht mehr vorhanden – Inlay neu platzieren"));
    const netz = await k.kern.anfrage("tessellieren", { handle: grund.basisHandle, qualitaet: "export" }, { signal: k.signal });
    q.tag = f.tag;
    q.flaeche = netzKontur(netz, q.ebene, p => p, f.tag);
    return q;
  }
  if (!regionIds.length) throw new Error(inGefuehrt() ? trs("Gezeichnete Formen auf einer waagrechten Fläche des Körpers wählen") : WERKSTATT_TEXTE.keineWahl);
  const cache = await regionenAktuell();
  const regionen = regionIds.flatMap(id => {
    const o = z.szene.objekte.get(id);
    if (istRegion(o)) return [o];
    const rs = cache.filter(r => r.id === id || r.kurven.includes(id));
    return rs.map(r => ({ id: r.id, art: "flaeche" as const, handle: r.handle, platzierung: EINS, sichtbar: true, gesperrt: false, name: inGefuehrt() ? trs("Form") : WERKSTATT_TEXTE.name }));
  }).filter((r, i, a) => a.findIndex(x => x.id === r.id) === i);
  if (!regionen.length) throw new Error(inGefuehrt() ? trs("Nur geschlossene Formen als Quelle wählen") : WERKSTATT_TEXTE.nurGeschlossen);
  const r = regionen[0];
  const ri = await k.kern.anfrage("info", { handle: r.handle }, { signal: k.signal });
  const re = ri.flaechen[0]?.ebene;
  if (!re) throw new Error(trs("Nur ebene Flächen"));
  const weltN = einheit(richtungAnwenden(r.platzierung, re.normale));
  if (Math.abs(weltN[2]) < Math.cos(Math.PI / 180)) throw new Error(trs("Senkrechte und schräge Flächen kommen in v1.1"));
  const weltP = anwenden(r.platzierung, ri.flaechen[0].mitte);
  for (const ziel of z.szene.objekte.values()) {
    if (ziel.art !== "koerper" || ziel.erzeuger?.art === "inlay" || !ziel.sichtbar || ziel.gesperrt || (nur && ziel.id !== nur.id)) continue;
    const merkmalSperre = merkmaleSperre(ziel);
    if (merkmalSperre) throw new Error(merkmalSperre.grund);
    if (platzierungPruefen(ziel.platzierung)) continue;
    const i = await k.kern.anfrage("info", { handle: ziel.handle }, { signal: k.signal });
    const inv = invers(ziel.platzierung), lp = anwenden(inv, weltP);
    for (const f of i.flaechen) {
      if (f.typ !== "eben" || !f.ebene) continue;
      const nw = einheit(richtungAnwenden(ziel.platzierung, f.ebene.normale));
      if (Math.abs(nw[2]) < Math.cos(Math.PI / 180) || Math.abs(punkt(minus(lp, f.ebene.ursprung), f.ebene.normale)) > 1e-4) continue;
      const dist = await k.kern.anfrage("messen", { a: { handle: ziel.handle, tag: f.tag }, b: { punkt: lp } }, { signal: k.signal });
      if (dist.abstand > 1e-4) continue;
      // Ursprung = Mitte der Region, auf die Fläche gelegt: liegt sicher auf ihr (eben gemessen) – dort sitzt der
      // Bezugs-Anker der Tasche. Der Flächenschwerpunkt kann in einem Loch liegen (Deckel-Öffnung).
      const e: Ebene = { ...f.ebene, ursprung: aufEbeneProjizieren(f.ebene, lp) };
      let kontur: Kontur2D = [];
      for (const reg of regionen) {
        const tr = (p: Vec3) => anwenden(inv, anwenden(reg.platzierung, p));
        const inf = await k.kern.anfrage("info", { handle: reg.handle }, { signal: k.signal });
        if (inf.flaechen.some(ff => !ff.ebene || Math.abs(punkt(minus(tr(ff.ebene.ursprung), e.ursprung), e.normale)) > 1e-4)) throw new Error(inGefuehrt() ? trs("Alle Formen müssen auf derselben Fläche des Körpers liegen") : WERKSTATT_TEXTE.eineFlaeche);
        kontur = vereinigen(kontur, await regionKontur(k.kern, reg.handle, e, tr, k.signal));
      }
      const netz = await k.kern.anfrage("tessellieren", { handle: ziel.basisHandle ?? ziel.handle, qualitaet: "export" }, { signal: k.signal });
      const basis = await k.kern.anfrage("info", { handle: ziel.basisHandle ?? ziel.handle }, { signal: k.signal });
      const basisFlaeche = basis.flaechen.find(b => b.ebene && punkt(b.ebene.normale, e.normale) > .999999 && Math.abs(punkt(minus(b.ebene.ursprung, e.ursprung), e.normale)) <= 1e-4 && b.tag === f.tag)
        ?? basis.flaechen.find(b => b.ebene && punkt(b.ebene.normale, e.normale) > .999999 && Math.abs(punkt(minus(b.ebene.ursprung, e.ursprung), e.normale)) <= 1e-4);
      if (!basisFlaeche) throw new Error(trs("Bezugsfläche in der Merkmal-Basis nicht gefunden"));
      return { ziel, ebene: e, kontur, tag: basisFlaeche.tag, flaeche: netzKontur(netz, e, p => p, basisFlaeche.tag) };
    }
  }
  throw new Error(
    inGefuehrt()
      ? nur ? trs`Die Form liegt nicht auf „${nur.name}“ – Kurven auf eine waagrechte Fläche dieses Körpers zeichnen` : trs("Die Form liegt auf keiner Fläche eines Körpers – Kurven auf die Fläche zeichnen")
      : nur ? WERKSTATT_TEXTE.nichtAuf(nur.name) : WERKSTATT_TEXTE.aufKeiner,
  );
}

// Parameter eines Merkmals v1 (0.8, mit Druckern und Profilen) lesbar machen – die Merkmal-Migration hebt sie beim
// Laden, ältere Stände (Autosave aus einer Zwischenversion) hier zur Sicherheit
const merkmalWerte = (m: Merkmal): InlayWerte => SCHEMA.parse(m.version < INLAY_VERSION ? inlayParameterMigrieren(m.parameter, m.parameter) : m.parameter);

async function planFuer(k: Pick<Kontext, "kern" | "signal">, q: Quelle, p: InlayWerte): Promise<InlayPlan> {
  const info = await k.kern.anfrage("info", { handle: q.ziel.basisHandle ?? q.ziel.handle }, { signal: k.signal });
  const e = q.ebene, wm = q.ziel.platzierung;
  const zFlaeche = anwenden(wm, e.ursprung)[2];
  const ecken: Vec3[] = [];
  for (const x of [info.min[0], info.max[0]]) for (const y of [info.min[1], info.max[1]]) for (const zz of [info.min[2], info.max[2]]) ecken.push(anwenden(wm, [x, y, zz]));
  const minZ = Math.min(...ecken.map(p => p[2])), maxZ = Math.max(...ecken.map(p => p[2]));
  const unten = richtungAnwenden(wm, e.normale)[2] < 0;
  return inlayPlan({ kontur: q.kontur, flaeche: q.flaeche, sitz: p.sitz, spalt: p.spalt, ...(p.tiefe > 0 && { tiefe: p.tiefe }), ueberstand: p.ueberstand, zFlaeche, zMinimum: minZ, unten, restboden: unten ? maxZ - zFlaeche : zFlaeche - minZ });
}

function werkzeugVon(m: Merkmal, e: Ebene): Werkzeug {
  return { art: "umriss", ebene: { ...e, ursprung: plus(e.ursprung, mal(e.normale, -Number(m.parameter.tiefeModell))) }, kontur: JSON.parse(String(m.parameter.tascheJson)), hoehe: Number(m.parameter.tiefeModell) + 1 };
}
function neuesMerkmal(q: Quelle, p: InlayWerte, plan: InlayPlan): Merkmal {
  const e = q.ebene;
  const ort: Merkmal["orte"][number] = { p: e.ursprung, achse: e.normale, x: e.xRichtung, flaeche: q.tag, tiefe: plan.tiefeModell };
  // Ort relativ zum Rahmen der Bezugsfläche des Erzeugers (wie gebaut) – so folgt die Tasche ihrer Fläche, wenn der
  // Erzeuger neu rechnet. Ohne Rahmen (ältere Projekte) bleibt der Ort körperlokal; das Nachrechnen prüft ihn dann nur.
  const bezug = q.ziel.erzeuger?.bezugsFlaechen?.find(b => b.tag === q.tag && b.rahmen && rahmenGueltig(b.rahmen));
  if (bezug?.rahmen) ort.anker = ankerAus(bezug.rolle, bezug.rahmen, ort.p, ort.achse, ort.x);
  return { id: q.merkmal?.id ?? neueId("inlay"), art: "inlay-tasche", version: INLAY_VERSION, parameter: { ...p, konturSvg: plan.konturSvg, konturJson: JSON.stringify(q.kontur), flaecheJson: JSON.stringify(q.flaeche), tascheJson: JSON.stringify(plan.tasche), tiefeModell: plan.tiefeModell, hoehe: plan.hoehe, delta: plan.delta }, orte: [ort], flaechen: [] };
}
type Bau = Awaited<ReturnType<typeof inlayBauen>>;
interface Stand { p: InlayWerte; plan: InlayPlan; merkmal: Merkmal }

// `neuPlatzieren` (Eigenschaften „verwaist – neu platzieren“): Bedienung wie beim Erzeugen – Regionen auf dem
// Körper des Merkmals wählen, Werte wie zuletzt; Enter ersetzt das verwaiste Merkmal (gleiche Id) samt Einlegern in
// EINEM Schritt.
export interface InlayStart { bearbeite?: string; id?: string; setzen?: Parameter; neuPlatzieren?: { objekt: string; merkmal: string } }
export async function inlayAusfuehrung(k: Kontext, o: { bearbeite?: string; setzen?: Parameter } = {}): Promise<void> {
  const par = k.parameter as InlayStart | undefined;
  const neuPlatz = par?.neuPlatzieren;
  let waise: { grund: Koerper; merkmal: Merkmal } | undefined;
  if (neuPlatz) {
    const g = k.zustand().szene.objekte.get(neuPlatz.objekt);
    const m = g?.art === "koerper" ? g.merkmale?.find((x) => x.id === neuPlatz.merkmal && x.art === "inlay-tasche") : undefined;
    if (g?.art !== "koerper" || !m) { k.ablehnen(trs("Diese Inlay-Tasche gibt es nicht (mehr)")); return; }
    if (!m.verwaist) { k.ablehnen(trs("Inlay-Tasche ist nicht verwaist – Werte mit Umschalt+E am Einleger ändern")); return; }
    waise = { grund: g, merkmal: m };
  }
  const bearbeiten = neuPlatz ? undefined : o.bearbeite ?? par?.bearbeite ?? par?.id;
  const ausgewaehlt = k.zustand().auswahl.objekte;
  // Neu platzieren: nur gewählte Regionen zählen (gewählt ist meist der Körper selbst, aus den Eigenschaften)
  const regionen = neuPlatz ? await regionenAktuell() : [];
  let ids = neuPlatz ? ausgewaehlt.filter((id) => istRegion(k.zustand().szene.objekte.get(id)) || regionen.some((r) => r.id === id)) : [...ausgewaehlt];
  const koerperGewaehlter = !neuPlatz && ids.length === 1 && k.zustand().szene.objekte.get(ids[0])?.art === "koerper";
  if (!bearbeiten && !koerperGewaehlter && !ids.length) {
    for (;;) {
      const a = await k.frage({ hinweis: inGefuehrt() ? (waise ? trs`Inlay neu platzieren: gezeichnete Formen auf „${waise.grund.name}“ anklicken – nochmal klicken wählt ab, Enter beendet` : trs("Gezeichnete Formen anklicken – nochmal klicken wählt ab, Enter beendet")) : waise ? WERKSTATT_TEXTE.neuPlatzieren(waise.grund.name) : WERKSTATT_TEXTE.anklicken, punkt: true, felder: [], fertigErlaubt: ids.length > 0 });
      if (a.art === "fertig" && ids.length) break;
      if (a.art !== "punkt" || !a.punkt.objekt) { k.ablehnen(inGefuehrt() ? trs("Eine gezeichnete Form auf einer Fläche des Körpers anklicken") : WERKSTATT_TEXTE.eineAnklicken); continue; }
      const id = a.punkt.objekt;
      if (!istRegion(k.zustand().szene.objekte.get(id)) && !(await regionenAktuell()).some(r => r.id === id)) { k.ablehnen(inGefuehrt() ? trs("Eine gezeichnete Form auf einer Fläche des Körpers anklicken") : WERKSTATT_TEXTE.eineAnklicken); continue; }
      ids = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    }
  }
  let q: Quelle;
  try {
    q = await quelleFinden(k, ids, bearbeiten, waise?.grund);
    if (waise) q.merkmal = waise.merkmal; // gleiche Id und Werte, Profile wie gebaut
  } catch (e) { if (k.signal.aborted) throw e; k.ablehnen(e instanceof Error ? e.message : String(e)); return; }
  const sperre = platzierungPruefen(q.ziel.platzierung);
  if (sperre) { k.ablehnen(sperre.grund); return; }
  let p = q.merkmal ? merkmalWerte(q.merkmal) : startParameter(INLAY) as InlayWerte;
  const startWerte = JSON.stringify(p);
  const startAuswahl = k.zustand().auswahl;
  const vorig = q.merkmal && !waise && k.quelle === "nutzer" ? nachjustierbar(k.zustand(), "inlay", bearbeiten ?? ids[0]) : null;
  const setzen = o.setzen ?? par?.setzen;
  if (setzen) p = SCHEMA.parse(kopplungAnwenden(INLAY, p, setzen));
  const wb = werkzeugbauFuer(k, { grenze: 8 });
  const bauen = async (st: Stand): Promise<Bau> => {
    const weitere: Handle[] = [];
    const eigene: Handle[] = [];
    const sitzung = wb.sitzung();
    try {
      for (const m of q.ziel.merkmale ?? []) {
        if (m.id === st.merkmal.id || m.verwaist) continue;
        const art = merkmalArt(m.art);
        if (!art) throw new Error(trs`Unbekanntes Merkmal „${m.art}“ – nicht nachrechenbar`);
        for (const w of art.werkzeuge(m, m.orte.map(o => ({ ...o })))) weitere.push(await sitzung.werkzeug(w));
      }
      return await inlayBauen(k.kern, { basis: q.ziel.basisHandle ?? q.ziel.handle, ebene: q.ebene, plan: st.plan, weitereWerkzeuge: weitere, signal: k.signal, belegen: h => { eigene.push(h); k.belegen(h); }, cache: sitzung });
    } catch (e) { void verdraengtFreigeben(k, eigene); throw e; } finally { sitzung.abgeben(); }
  };
  const weg = (b: Bau) => { void verdraengtFreigeben(k, [b.grund, ...b.inlays, ...b.werkzeuge, ...b.zwischen]); };
  const v = new Vorschau<Stand, Bau>(bauen, weg);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ende = false;
  v.onAenderung = s => {
    if (ende || k.signal.aborted) return;
    if (s.ergebnis && !s.veraltet) {
      vorschauListe.value = [{ handle: s.ergebnis.grund, matrix: q.ziel.platzierung, stil: "vorschau" }, ...s.ergebnis.inlays.map(handle => ({ handle, matrix: q.ziel.platzierung, stil: "kopie" as const }))];
      const inlays = [...k.zustand().szene.objekte.values()].filter(o => o.art === "koerper" && o.erzeuger?.art === "inlay" && o.erzeuger.parameter.grund === q.ziel.id && o.erzeuger.parameter.merkmal === q.merkmal?.id);
      vorschauErsetztListe.value = [q.ziel.id, ...inlays.map(o => o.id)];
    }
  };
  k.amEnde(() => { ende = true; clearTimeout(timer); v.verwerfen(); vorschauListe.value = []; vorschauErsetztListe.value = []; hilfslinien.value = []; });
  let st: Stand;
  const stand = async (): Promise<Stand> => { const plan = await planFuer(k, q, p); return { p, plan, merkmal: neuesMerkmal(q, p, plan) }; };
  st = await stand();
  const zeigen = (s: Stand) => {
    clearTimeout(timer);
    hilfslinien.value = [...alleRinge(s.plan.tasche), ...alleRinge(s.plan.inlay)].map(r => [...r, r[0]].map(([u, v]) => anwenden(q.ziel.platzierung, ausEbene(q.ebene, u, v))));
    if (!s.plan.machbar) { v.verwerfen(); vorschauListe.value = []; vorschauErsetztListe.value = []; return; }
    timer = setTimeout(() => { if (!ende && !k.signal.aborted) v.setze(s); }, 300);
  };
  zeigen(st);
  for (;;) {
    const f = fragenMitWerten(inlayFragen(p), p);
    // Auto-Felder bleiben leer; −1 ist nur der explizite Seitenfeldwert für „auto“.
    f.felder = inlayFragen(p).felder;
    const a = setzen ? { art: "fertig" as const } : await k.frage({
      hinweis: trs`${waise ? trs("Inlay neu platzieren") : q.merkmal ? trs("Inlay ändern") : trs("Inlay")} – Werte ändern, Enter übernimmt`, punkt: false, felder: f.felder, gruppen: f.gruppen, fertigErlaubt: true,
      info: [
        { name: trs("Spalt je Seite"), wert: `${mm(st.plan.spalt)} mm · ${p.sitz} · ${Math.abs(p.spalt - SITZ_SPALT[p.sitz]) < 1e-9 ? trs("Startwert") : trs("von Hand")}` },
        { name: trs("Höhen"), wert: trs`Tasche ${mm(st.plan.tiefe)} · Inlay ${mm(st.plan.hoehe)} · Überstand ${mm(st.plan.delta)} mm` },
        { name: trs("Teile"), wert: `${st.plan.inlay.length}` },
        ...st.plan.fehler.map(wert => ({ name: trs("Fehler"), wert })), ...st.plan.warnungen.map(wert => ({ name: trs("Hinweis"), wert })),
        ...(v.zustand.fehler ? [{ name: trs("Vorschau"), wert: v.zustand.fehler.message }] : []),
      ],
      beiEingabe: werte => {
        // Noch unbestätigte Leistenwerte: keine Szene ändern; verspätete Planungen dürfen
        // niemals eine neuere Vorschau ersetzen.
        const neu = { ...p, ...(werte[0] !== null && werte[0] !== undefined && { tiefe: werte[0] }), ...(werte[1] !== null && werte[1] !== undefined && { ueberstand: werte[1] }), ...(werte[2] !== null && werte[2] !== undefined && { spalt: werte[2] }) };
        const test = SCHEMA.safeParse(neu);
        if (!test.success) return;
        const generation = ++eingabeGeneration;
        void planFuer(k, q, test.data).then(plan => { if (ende || generation !== eingabeGeneration) return; zeigen({ p: test.data, plan, merkmal: neuesMerkmal(q, test.data, plan) }); }).catch(() => {});
      },
    });
    eingabeGeneration++;
    if (a.art !== "fertig") {
      const antwort = antwortAnwenden(INLAY, f, p, a);
      if (!antwort.ok) { k.ablehnen(antwort.grund); continue; }
      p = antwort.p as InlayWerte;
      st = await stand(); zeigen(st);
      continue;
    }
    clearTimeout(timer);
    if (q.merkmal && !waise && JSON.stringify(p) === startWerte) return;
    if (!st.plan.machbar) { k.ablehnen(st.plan.fehler.join(" · ")); if (setzen) return; continue; }
    let b: Bau;
    try { await v.untaetig(); b = v.passtZu(st) ? v.uebernehmen()! : await bauen(st); }
    catch (e) { if (k.signal.aborted) throw e; k.ablehnen(trs`Inlay: ${e instanceof Error ? e.message : String(e)}`); if (setzen) return; continue; }
    const z = k.zustand();
    if (z.szene.objekte.get(q.ziel.id) !== q.ziel) { weg(b); k.ablehnen(trs("Grundkörper wurde während der Berechnung geändert – Inlay neu starten")); return; }
    const ergebnisTags = new Set((await k.kern.anfrage("info", { handle: b.grund }, { signal: k.signal })).flaechen.map(f => f.tag));
    const werkzeugTags: number[] = [];
    for (const h of b.werkzeuge) werkzeugTags.push(...(await k.kern.anfrage("info", { handle: h }, { signal: k.signal })).flaechen.map(f => f.tag));
    st.merkmal = { ...st.merkmal, flaechen: [...new Set([...tagsNachfuehren(werkzeugTags, b.historie).values()].flat())].filter(t => ergebnisTags.has(t)) };
    const merkmale = [...(q.ziel.merkmale ?? []).filter(m => m.id !== st.merkmal.id).map(m => ({ ...m, flaechen: [...new Set([...tagsNachfuehren(m.flaechen, b.historie).values()].flat())].filter(t => ergebnisTags.has(t)) })), st.merkmal];
    // Die Tasche ändert die Geometrie: ein Import ist danach bearbeitet (wie bei flach())
    let szene = mitObjekt(z.szene, alsBearbeitet(q.ziel, { ...q.ziel, handle: b.grund, basisHandle: q.ziel.basisHandle ?? q.ziel.handle, merkmale, flaechenFarben: farbenNachfuehren(q.ziel.flaechenFarben, b.historie) }));
    const alt = [...szene.objekte.values()].filter((o): o is Koerper => o.art === "koerper" && o.erzeuger?.art === "inlay" && o.erzeuger.parameter.grund === q.ziel.id && o.erzeuger.parameter.merkmal === st.merkmal.id);
    const idListe: string[] = [];
    const gueltigeTags = new Map<string, Set<number>>([[q.ziel.id, ergebnisTags]]);
    let farbenEntfernt = 0;
    const alteIds = JSON.parse(String(q.merkmal?.parameter.inlayIds ?? "[]")) as string[];
    const bearbeitetAlt = alteIds.some(id => { const x = z.szene.objekte.get(id); return x?.art === "koerper" && x.erzeuger?.art !== "inlay"; });
    for (const [i, handle] of b.inlays.entries()) {
      const vorher = alt[i];
      const id = vorher?.id ?? neueId(); idListe.push(id);
      const tags = new Set((await k.kern.anfrage("info", { handle }, { signal: k.signal })).flaechen.map(f => f.tag));
      gueltigeTags.set(id, tags);
      const flaechenFarben = (vorher?.flaechenFarben ?? []).filter(([tag]) => tags.has(tag));
      farbenEntfernt += (vorher?.flaechenFarben.length ?? 0) - flaechenFarben.length;
      const farbName = FARBEN.find(([, c]) => c === p.farbe)?.[0] ?? trs("Farbe");
      szene = mitObjekt(szene, { ...(vorher ?? { sichtbar: true, gesperrt: false, flaechenFarben: [] }), id, art: "koerper", name: trs`Inlay (${farbName})${b.inlays.length > 1 ? ` ${i + 1}` : ""}`, flaechenFarben, handle, platzierung: q.ziel.platzierung, druckbar: true, druckOben: einheit(richtungAnwenden(invers(q.ziel.platzierung), [0, 0, 1])), farbe: p.farbe, erzeuger: { art: "inlay", version: INLAY_VERSION, parameter: { ...p, grund: q.ziel.id, merkmal: st.merkmal.id } } });
    }
    // Ein neues Teilbild ersetzt nur intakte, zugehörige Inlays. Direkt bearbeitete
    // Einleger haben keinen Erzeuger mehr und bleiben bewusst unberührt.
    if (alt.length > b.inlays.length) {
      const objekte = new Map(szene.objekte);
      for (const o of alt.slice(b.inlays.length)) objekte.delete(o.id);
      szene = { ...szene, objekte };
    }
    // Neue Topologie darf keine Maße oder Farben auf verschwundenen Tags hinterlassen.
    const massWeg = [...szene.objekte.values()].filter(o => o.art === "mass" && o.ziele.some(z =>
      !szene.objekte.has(z.objekt) || (z.tag !== undefined && gueltigeTags.has(z.objekt) && !gueltigeTags.get(z.objekt)!.has(z.tag))));
    if (massWeg.length) szene = ohneObjekte(szene, massWeg.map(m => m.id));
    st.merkmal.parameter.inlayIds = JSON.stringify(idListe);
    const neu = { szene, auswahl: { objekte: idListe, teile: [] } };
    const name = waise ? trs("Inlay neu platziert") : q.merkmal ? trs("Inlay ändern") : trs("Inlay");
    const vorher = k.zustand();
    if (vorig && nachjustierbar(vorher, "inlay", bearbeiten ?? ids[0]) === vorig && !k.signal.aborted) zustandUebernehmen(vorig.name, neu, false, { ersetzen: true });
    else k.uebernehmen(name, neu);
    erzeugerLaufMerken(k.quelle === "nutzer" ? { art: "inlay", befehl: INLAY_BEFEHL, name: vorig?.name ?? name, zustand: k.zustand(), stand: standZaehler.peek(), vorher: vorig?.vorher ?? vorher, ids: [...idListe, q.ziel.id], parameter: { ...p }, auswahl: startAuswahl } : null);
    vorgabenMerken(INLAY_BEFEHL, p);
    meldung.value = { text: trs`Inlay ${waise ? trs("neu platziert") : q.merkmal ? trs("geändert") : "erzeugt"}${massWeg.length || farbenEntfernt ? trs` · ${massWeg.length} Maße und ${farbenEntfernt} Flächenfarben auf entfallenen Referenzen entfernt` : ""}${bearbeitetAlt ? trs(" · Direkt bearbeitetes altes Inlay bleibt stehen") : ""}${alt.some(a => a.platzierung.some((x, i) => x !== q.ziel.platzierung[i])) ? trs(" · Einleger auf die Lage des Grundkörpers zurückgesetzt") : ""}`, art: "info" };
    void verdraengtFreigeben(k, [...b.werkzeuge, ...b.zwischen]);
    return;
  }
}
let eingabeGeneration = 0;

// ── Migration v1 → v2 ──────────────────────────────────────────────────────────────────────────────
// Erzeuger an den Einlegern: die wirksamen Maße stehen am Merkmal des Grundkörpers (tiefeModell, hoehe)
export function inlayMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const grund = typeof alt.grund === "string" ? k?.objektVon?.(alt.grund) : undefined;
  const m = Array.isArray(grund?.merkmale) ? (grund.merkmale as { id?: unknown; parameter?: Record<string, unknown> }[]).find(x => x.id === alt.merkmal) : undefined;
  return inlayParameterMigrieren(alt, m?.parameter) as Parameter;
}

export const INLAY: ErzeugerDef<InlayWerte, InlayWerte> = {
  art: "inlay", version: INLAY_VERSION, befehl: INLAY_BEFEHL, name: trs("Inlay"), schema: SCHEMA,
  vorgaben, migrieren: inlayMigrieren, kopplung: INLAY_KOPPLUNG, plan: p => ({ ok: true, plan: p }), fragen: p => inlayFragen(p),
  // Die Geometrie braucht Ziel + Merkmale; der spezialisierte Lauf des Rahmens ist auch für
  // Umschalt+E/erzeuger.setzen zuständig und ersetzt beide Körper atomar.
  ausfuehren: inlayAusfuehrung,
  bauen: async (kern, p, o) => {
    const grund = zustand.peek().szene.objekte.get(p.grund);
    if (grund?.art !== "koerper") throw new Error(trs("Grundkörper nicht mehr vorhanden"));
    const m = grund.merkmale?.find(m => m.id === p.merkmal);
    if (!m || !grund.basisHandle) throw new Error(trs("Inlay-Merkmal nicht mehr vorhanden; Grundkörper wurde direkt bearbeitet"));
    const q = gespeicherteQuelle(grund, m);
    const plan = await planFuer({ kern, signal: o.signal }, q, p);
    const b = await inlayBauen(kern, { basis: grund.basisHandle, ebene: q.ebene, plan, cache: o.cache, signal: o.signal, belegen: o.belegen });
    return { teile: b.inlays.map((handle, i) => ({ rolle: `inlay-${i}`, name: trs("Inlay"), handle, anordnung: grund.platzierung, druckOben: einheit(richtungAnwenden(invers(grund.platzierung), [0, 0, 1])), druckbar: true })), info: [], hinweise: plan.warnungen };
  },
};
// ── Merkmal „inlay-tasche“ ──
const ortEbene = (o: { p: Vec3; achse: Vec3; x: Vec3 }): Ebene => ({ ursprung: o.p, normale: o.achse, xRichtung: o.x });
// Rahmen eines Orts als Matrix (Spalten x, y = n × x, n, p) – wie ausEbene
const ortMatrix = (o: { p: Vec3; achse: Vec3; x: Vec3 }): Matrix4 => { const y = ebenenY(ortEbene(o)); return [...o.x, 0, ...y, 0, ...o.achse, 0, ...o.p, 1]; };

// Nach einem Erzeuger-Neubau: die Tasche muss wie beim Anlegen samt Randabstand ganz auf ihrer Fläche liegen (alle
// ebenen Flächen der basis in ihrer Ebene) – sonst verwaist, statt angeschnitten oder ins Leere gezogen zu werden.
// Danach der Restboden (wie beim Anlegen exakt): ein dünnerer Deckel darf die Tasche nicht durchbrechen oder
// weniger als RESTBODEN_MIN (0,6, früher 3 Schichten) Boden lassen – sonst verwaist (nicht abgezogen) mit Meldung,
// statt still durchzuschneiden.
async function taschePruefen(kern: KernV2, b: Parameters<NonNullable<MerkmalArt["pruefen"]>>[1], m: Merkmal, orte: readonly { p: Vec3; achse: Vec3; x: Vec3 }[]): Promise<string | null> {
  const randabstand = RANDABSTAND;
  const tasche = JSON.parse(String(m.parameter.tascheJson)) as Kontur2D;
  let netz: Netz | null = null;
  for (const o of orte) {
    const e = ortEbene(o);
    const flaechen = (await b.info()).flaechen.filter(f => f.typ === "eben" && f.ebene && punkt(einheit(f.ebene.normale), e.normale) > .9999 && Math.abs(punkt(minus(f.ebene.ursprung, e.ursprung), e.normale)) <= 1e-4);
    if (!flaechen.length) return trs("keine Fläche mehr in der Ebene der Tasche");
    netz ??= await kern.anfrage("tessellieren", { handle: b.basis, qualitaet: "export" }, { signal: b.signal });
    const auf = vereinigen(...flaechen.map(f => netzKontur(netz!, e, p => p, f.tag)));
    if (!taschePasst(tasche, auf, randabstand)) return trs`Tasche läge nicht mehr ganz auf der Fläche${randabstand > 0 ? trs` – Randabstand ${mm(randabstand)} mm` : ""}`;
  }
  const rest = RESTBODEN_MIN, tiefe = Number(m.parameter.tiefeModell), soll = konturFlaeche(tasche) * rest;
  const erzeugt: Handle[] = [];
  try {
    for (const o of orte) {
      const e = ortEbene(o);
      // Prisma der Tasche vom Boden − Restboden bis zum Boden: liegt es ganz im Material, ist der Restboden da
      const probe = await konturHochziehen(kern, tasche, { ebene: { ...e, ursprung: plus(e.ursprung, mal(e.normale, -tiefe - rest)) }, hoehe: rest, vereinen: false, signal: b.signal, belegen: h => void erzeugt.push(h) });
      erzeugt.push(...probe.zwischen);
      let volumen = 0;
      for (const h of probe.koerper) {
        const schnitt = await kern.anfrage("boolean", { art: "schneiden", ziel: b.basis, werkzeuge: [h] }, { signal: b.signal });
        erzeugt.push(schnitt.koerper);
        volumen += (await kern.anfrage("info", { handle: schnitt.koerper }, { signal: b.signal })).volumen;
      }
      if (volumen < soll * (1 - 1e-4)) return trs`Restboden unter der Tasche dünner als ${mm(rest)} mm – Deckel dicker oder Tasche flacher`;
    }
    return null;
  } finally {
    await sicherFreigeben(kern, erzeugt).catch(() => []);
  }
}

// Einleger folgen ihrer Tasche (gleiche starre Bewegung, körperlokal; Platzierung = die des Grundkörpers bleibt).
// Verwaiste Tasche: die Einleger bleiben unverändert stehen.
async function einlegerNachfuehren(k: Pick<Kontext, "kern" | "signal" | "belegen">, s: Szene, grund: string, alt: Merkmal, neu: Merkmal): Promise<{ szene: Szene; hinweise: string[] }> {
  const einleger = [...s.objekte.values()].filter((o): o is Koerper => o.art === "koerper" && o.erzeuger?.art === "inlay" && o.erzeuger.parameter.grund === grund && o.erzeuger.parameter.merkmal === neu.id);
  if (!einleger.length) return { szene: s, hinweise: [] };
  if (neu.verwaist) return { szene: s, hinweise: alt.verwaist ? [] : [trs`${einleger.length === 1 ? trs("Einleger bleibt") : trs`${einleger.length} Einleger bleiben`} unverändert stehen`] };
  const t = matMal(ortMatrix(neu.orte[0]), invers(ortMatrix(alt.orte[0])));
  if (t.every((v, i) => Math.abs(v - EINS[i]) <= 1e-9)) return { szene: s, hinweise: [] };
  let szene = s;
  const hinweise: string[] = [];
  for (const o of einleger) {
    const r = await k.kern.anfrage("einbacken", { handle: o.handle, matrix: t }, { signal: k.signal });
    k.belegen(r.handle);
    szene = mitObjekt(szene, { ...o, handle: r.handle, flaechenFarben: farbenNachfuehren(o.flaechenFarben, r.historie) });
    const x = masseNachfuehren(szene, o.id, [r.historie]);
    szene = x.szene;
    hinweise.push(...x.hinweise);
  }
  return { szene, hinweise };
}

export const INLAY_KATALOG: Befehl = {
  id: INLAY_BEFEHL, typ: "werkzeug", kategorie: "verbinden", kontext: { rang: 29, wenn: ["kurve"] }, name: trs("Inlay"), gruppe: "erzeuger", symbol: "▧", braucht: ["region", "kurve"],
  alltag: trs("Logo oder Form einsetzen"), suchbegriffe: ["einleger", "intarsie", "logo einsetzen", "mehrfarbig"],
  beschreibung: WERKSTATT_TEXTE.beschreibung, // „Geführt“: befehle/alltag.ts
};
// Merkmal-Art und ihre Bedienung kennt die Anmeldung noch nicht – sie laufen über `start`
function merkmalAnmelden(): Abmelden {
  const neu = !merkmalArt("inlay-tasche");
  if (neu) merkmalArtAnmelden({ art: "inlay-tasche", version: INLAY_VERSION, migrieren: (alt) => inlayParameterMigrieren(alt, alt), werkzeuge: (m, orte) => orte.map(o => werkzeugVon(m, ortEbene(o))), pruefen: taschePruefen, nachfuehren: einlegerNachfuehren });
  // Eigenschaften „verwaist – neu platzieren“: der Inlay-Befehl mit neuPlatzieren; eine Ablehnung ohne Folgefrage als Meldung
  try {
    merkmalBedienungAnmelden({
      art: "inlay-tasche", name: trs("Inlay-Tasche"),
      neuPlatzieren: (objekt, merkmal) => void starten(INLAY_BEFEHL, { parameter: { neuPlatzieren: { objekt, merkmal } } satisfies InlayStart }).then(r => {
        if (r.status === "fertig" && r.abgelehnt) meldung.value = { text: trs`Inlay neu platzieren: ${r.abgelehnt.grund}`, art: "info" };
      }),
    });
  } catch (e) {
    if (neu) merkmalArtAbmelden("inlay-tasche");
    throw e;
  }
  return () => {
    merkmalBedienungAbmelden("inlay-tasche");
    if (neu) merkmalArtAbmelden("inlay-tasche");
  };
}
export const inlayAnmelden = (): Abmelden =>
  registriere({ id: "inlay", name: trs("Inlay"), erzeuger: [INLAY], befehle: [{ katalog: INLAY_KATALOG, ausfuehrung: erzeugerAusfuehrung(INLAY), skript: INLAY_SKRIPT, taste: "i" }], start: merkmalAnmelden });
