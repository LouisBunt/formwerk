import { rollenLesen } from "../szene/rollen.ts";
import { erzeugerParameter, erzeugerSchemaBild } from "./erzeuger-parameter.ts";
import { rezeptSchemaBild } from "../rezepte/zugriff.ts";
// Fern-Methode stapel.ausfuehren (Form nach SolidCraft crates/mcp tools.rs: Stapel mit Rollback): viele
// Schritte – Befehle, Objekt ändern, Erzeuger anlegen und setzen, Prüfungen – werden EIN Verlaufsschritt. DOM-frei
// (Test: scripts/fern-stapel-test.ts).
//
// Ablauf: Marke setzen, die Schritte der Reihe nach über die internen Ausführungen der Einzelmethoden (unter der schon
// gehaltenen Sperre – nicht erneut über den Verteiler, sonst wartete der Stapel auf sich selbst), Aliase und Abfragen
// je Schritt frisch auflösen, am Ende die Schritte seit der Marke zu einem Eintrag zusammenfassen (Zwischenstände als
// Teilschritte). Scheitert ein Schritt oder eine Prüfung: genau zurück zur Marke – aber nie über den Nutzer hinweg
// (sein Befehl läuft, er hat abgebrochen oder einen eigenen Schritt gemacht): dann bleibt es stehen, der Fehler sagt warum.
// Probelauf (pruefen): rechnen, berichten, zurücksetzen. Fortschritt je Schritt i von n, darin der des Schritts.

import { infoVon } from "../app/infos.ts";
import { type Marke, markeZusammenfassen, mitHerkunft, schritteSeitMarke, stand, uebernehmen, zustand } from "../app/zustand.ts";
import { abbrechen, Abbruch, type Antwort, type FeldWert, naechsteAnforderung, starten } from "../befehle/rahmen.ts";
import { befehl } from "../befehle/register.ts";
import { erzeugerSetzenFern } from "../erzeuger/ablauf.ts";
import { erzeugerArten, erzeugerDef } from "../erzeuger/registry.ts";
import { unterschied, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { bisNutzerFertig, teilFortschritt } from "./ereignisse.ts";
import { type BefehlKurz, mm, mm3, vecMm } from "./ergebnisse.ts";
import { abbildung, objekteKurz } from "./kurzform.ts";
import { ablaufBeenden, ablaufBeginnen, DURCH_NUTZER, DURCH_STOPP, fernHerkunft, zurueckZurMarke } from "./marken.ts";
import { befehlAusfuehrenFern } from "./methoden-befehl.ts";
import { messenRechnen, messWert } from "./methoden-messen.ts";
import { objektAendernFern, weltHuelle } from "./methoden-objekt.ts";
import { befehlFrei, kernNoetig, objektBild, objektId, standPruefen } from "./methoden-szene.ts";
import { ALIAS_BEZUG, type Params, PARAM_GRENZEN, type SkriptAntwort, type StapelErgebnis, type StapelSchritt, type Vec3 } from "./protokoll.ts";
import { clientAnzeige, FernFehler, type FernKontext, fehlerBild, methodeAnmelden } from "./verteiler.ts";

const STANDARD_ZEITLIMIT_S = 600;
const HUELLE_TOL = 0.01; // mm (pruefe min/max)
const VOLUMEN_REL = 1e-4; // pruefe volumen, relativ

// ── Aliase ───────────────────────────────────────────────────────────────────────────────────────────────

// „$platte“, „$geh.deckel“ (Rolle im Satz), „$geh.2“ (weiteres neues Objekt) – vergeben wird wie ALIAS_MUSTER, gelesen
// wie ALIAS_BEZUG (protokoll.ts)
const istAlias = (x: unknown): x is string => typeof x === "string" && ALIAS_BEZUG.test(x);

export class Aliase {
  readonly tabelle: Map<string, string>;
  constructor(start: Record<string, string> = {}) {
    this.tabelle = new Map(Object.entries(start));
  }
  aufloesen(ref: string): string {
    if (!istAlias(ref)) return ref;
    const id = this.tabelle.get(ref);
    if (id !== undefined) return id;
    const da = [...this.tabelle.keys()];
    throw new FernFehler("nicht_gefunden", `Alias „${ref}“ gibt es nicht${da.length ? ` – vergeben: ${da.slice(0, 8).join(", ")}` : " – erst mit als in einem früheren Schritt vergeben"}`, { was: "objekt", id: ref });
  }
  // Nach einem Schritt mit als: das erste neue Objekt (sonst das geänderte), weitere neue als .2 …, Satzteile mit Rolle
  vergeben(als: string, neu: readonly string[], geaendert: readonly string[], szene: ReadonlyMap<string, SzObjekt>): boolean {
    const ziel = neu[0] ?? geaendert[0];
    if (ziel === undefined) return false;
    this.tabelle.set(als, ziel);
    neu.slice(1).forEach((id, i) => this.tabelle.set(`${als}.${i + 2}`, id));
    for (const id of neu) {
      const o = szene.get(id);
      const rolle = o && "erzeuger" in o ? o.erzeuger?.satz?.rolle : undefined;
      if (rolle) this.tabelle.set(`${als}.${rolle}`, id);
    }
    return true;
  }
}

// Kurzschrift-Punkt „@x,y,z|$platte|7“ oder „key=$alias“: der Objekt-Teil darf ein Alias sein
function antwortAufloesen(a: SkriptAntwort, al: Aliase): SkriptAntwort {
  if (typeof a === "string") {
    const t = a.trim();
    if (t.startsWith("@")) {
      const teile = t.split("|");
      if (teile[1] !== undefined && istAlias(teile[1].trim())) teile[1] = al.aufloesen(teile[1].trim());
      return teile.join("|");
    }
    const eq = t.indexOf("=");
    if (eq > 0) {
      const rechts = t.slice(eq + 1).trim();
      if (istAlias(rechts)) return `${t.slice(0, eq + 1)}${al.aufloesen(rechts)}`;
    }
    return a;
  }
  if (a && typeof a === "object" && "punkt" in a && istAlias(a.objekt)) return { ...a, objekt: al.aufloesen(a.objekt) };
  return a;
}

// Aliase überall in Bezügen: Objekte der Auswahl, Teilbezüge samt verschachtelter Abfragen (angrenzend, nicht, oder)
// und Messziele – jeder Text, der wie ein Alias aussieht, ist einer (Namen beginnen nie mit $)
function aliaseTief<T>(x: T, al: Aliase): T {
  if (typeof x === "string") return (istAlias(x) ? al.aufloesen(x) : x) as T;
  if (Array.isArray(x)) return x.map((y) => aliaseTief(y, al)) as T;
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, aliaseTief(v, al)])) as T;
}
const auswahlAufloesen = (a: NonNullable<Params<"befehl.ausfuehren">["auswahl"]>, al: Aliase) => aliaseTief(a, al);

// ── Ein Schritt ──────────────────────────────────────────────────────────────────────────────────────────

interface SchrittWirkung {
  daten?: Record<string, unknown>;
  neu: string[];
  geaendert: string[];
  pruefung?: boolean;
}

const schrittArt = (s: StapelSchritt) => ("befehl" in s ? "befehl" : "objekt" in s ? "objekt" : "erzeuger" in s ? "erzeuger" : "setzen" in s ? "setzen" : "pruefe");
const schrittText = (s: StapelSchritt): string => ("befehl" in s ? (s.name ?? s.befehl) : "objekt" in s ? "Objekt ändern" : "erzeuger" in s ? `Erzeuger ${s.erzeuger.art}` : "setzen" in s ? "Parameter setzen" : "Prüfen");

async function erzeugerAblegen(ids: string[], ablage: "frei" | "mitte" | [number,number,number] | undefined, kx: FernKontext) {
  if (!ids.length || !ablage || ablage === "frei") return;
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
  for (const id of ids) {
    const o = zustand.peek().szene.objekte.get(id)!;
    const h = await weltHuelle(o);
    if (h) for (let i=0;i<3;i++) { min[i]=Math.min(min[i],h.min[i]); max[i]=Math.max(max[i],h.max[i]); }
  }
  if (!min.every(Number.isFinite)) throw new FernFehler("params", "Erzeuger hat keine Hülle für die Ablage");
  const ziel = ablage === "mitte" ? [0,0,0] : ablage;
  const um = [ziel[0]-(min[0]+max[0])/2,ziel[1]-(min[1]+max[1])/2,ziel[2]-min[2]];
  await befehlAusfuehrenFern({id:"transform.verschieben",parameter:{um},auswahl:{objekte:ids}},kx);
}

// Ein Erzeuger-Teil neu anlegen: sein Befehl mit leerer Auswahl (sonst bearbeitete er ein gewähltes), je Parameter eine
// Feld-Antwort wie in der Leiste, dann Enter. Lehnt er einen Wert ab, endet der Befehl ohne Schritt.
async function erzeugerAnlegen(e: Extract<StapelSchritt, { erzeuger: unknown }>["erzeuger"], kx: FernKontext, opt: StapelOptionen = {}): Promise<SchrittWirkung> {
  if (opt.aliasNamen && e.name === undefined && e.als) e = { ...e, name: e.als.slice(1) };
  const def = erzeugerDef(e.art);
  if (!def) throw new FernFehler("nicht_gefunden", `Erzeuger „${e.art}“ gibt es nicht – bekannt: ${erzeugerArten().join(", ")}`, { was: "erzeuger", id: e.art });
  if (!befehl(def.befehl)?.ausfuehren) throw new FernFehler("nicht_gebaut", `Der Befehl „${def.befehl}“ von ${def.name} ist hier nicht eingerichtet`, { id: def.befehl });
  if (["quader","zylinder","kugel"].includes(e.art)) {
    const p = def.schema.parse({ ...def.vorgaben(), ...e.parameter });
    const parameter = e.art === "quader" ? { mitte: [0,0,0], groesse:[p.breite,p.tiefe,p.hoehe] } : { mitte:[0,0,0],radius:p.radius,...(e.art === "zylinder" && {hoehe:p.hoehe}) };
    const r = await befehlAusfuehrenFern({id:def.befehl,parameter,name:e.name,auswahl:{objekte:[]}},kx);
    await erzeugerAblegen(r.neu,e.ablage,kx);
    return {neu:r.neu,geaendert:r.geaendert,daten:r.daten};
  }
  befehlFrei(`${def.name} anlegen`);
  await kernNoetig(kx);
  const vorher = zustand.peek();
  const ende = starten(def.befehl, { quelle: "fern", parameter: { auswahl: { objekte: [], teile: [] } } });
  let daten: Record<string, unknown> | undefined;
  const ab = () => abbrechen("fern");
  kx.signal.addEventListener("abort", ab, { once: true });
  try {
    let f = await naechsteAnforderung(undefined, undefined, kx.signal);
    const geben = async (a: Antwort, was: string) => {
      if (!f) throw new FernFehler("befehl_fehler", `${def.name} endete vor ${was}`, { text: `${def.name} endete vorzeitig` });
      const jetzt = f;
      jetzt.beantworten(a);
      f = await naechsteAnforderung(jetzt, undefined, kx.signal);
      if (f?.abgelehnt) {
        abbrechen("fern");
        throw new FernFehler("params", `${def.name}: ${was} abgelehnt – ${f.abgelehnt.grund}`, { probleme: [{ pfad: a.art === "feld" ? `parameter.${a.feld}` : "parameter", text: f.abgelehnt.grund }] });
      }
    };
    for (const [k, v] of Object.entries(e.parameter ?? {})) await geben({ art: "feld", feld: k, wert: v as FeldWert }, `„${k}“`);
    await geben({ art: "fertig" }, "Enter");
    const r = await ende;
    daten = r.daten;
    if (r.status !== "fertig" || !r.schritte?.length) throw new FernFehler("befehl_fehler", `${def.name}: nichts angelegt (${r.meldung ?? r.status})`, { text: r.meldung ?? r.status, ...(r.code && { kernCode: r.code }) });
  } finally {
    kx.signal.removeEventListener("abort", ab);
  }
  const d = unterschied(vorher.szene, zustand.peek().szene);
  if (e.name !== undefined && d.neu[0] !== undefined) await objektAendernFern({ ids: [d.neu[0]], name: e.name }, kx);
  await erzeugerAblegen(d.neu,e.ablage,kx);
  return { neu: d.neu, geaendert: d.geaendert, daten };
}

// Prüfung gegen Ist: Hülle (exakt, Welt) über die Objekte, Volumen der Körper, gültig; dazu eine Messung mit Soll
async function pruefen(p: Extract<StapelSchritt, { pruefe: unknown }>["pruefe"], ids: readonly string[], al: Aliase, kx: FernKontext): Promise<void> {
  const ist: Record<string, unknown> = {};
  const soll: Record<string, unknown> = {};
  const fehler: string[] = [];
  if (p.messen) await messungPruefen(p, al, kx, ist, soll, fehler);
  const nurMessen = p.min === undefined && p.max === undefined && p.volumen === undefined && p.gueltig === undefined;
  if (nurMessen) {
    if (fehler.length) throw new PruefFehler(`Prüfung: ${fehler.join(" · ")}`, ist, soll);
    return;
  }
  const szene = zustand.peek().szene;
  const objekte = ids.map((id) => szene.objekte.get(id)).filter((o): o is SzObjekt => !!o);
  if (!objekte.length) throw new FernFehler("params", "pruefe ohne objekt braucht einen vorigen Schritt, der etwas anlegt oder ändert", { probleme: [{ pfad: "pruefe.objekt", text: "objekt angeben" }] });
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  let gueltig = true;
  for (const o of objekte) {
    const h = await weltHuelle(o);
    if (h) for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i]!, h.min[i]!)), (max[i] = Math.max(max[i]!, h.max[i]!));
    if (o.art === "koerper") {
      const info = await infoVon(o.handle);
      volumen += info.volumen * abbildung(o.platzierung).detBetrag;
      gueltig &&= info.gueltig;
    }
  }
  const tol = p.toleranz ?? HUELLE_TOL;
  const vec = (was: "min" | "max", s: Vec3, i0: Vec3) => {
    ist[was] = vecMm(i0);
    soll[was] = s;
    if (s.some((x, i) => !(Math.abs(x - i0[i]!) <= tol))) fehler.push(`${was} ist ${vecMm(i0).join("; ").replace(/\./g, ",")}, soll ${s.join("; ").replace(/\./g, ",")}`);
  };
  if (p.min) vec("min", p.min, min);
  if (p.max) vec("max", p.max, max);
  if (p.volumen !== undefined) {
    ist.volumen = mm3(volumen);
    soll.volumen = p.volumen;
    if (!(Math.abs(volumen - p.volumen) <= Math.max(1e-6, Math.abs(p.volumen) * VOLUMEN_REL))) fehler.push(`Volumen ist ${String(mm3(volumen)).replace(".", ",")} mm³, soll ${String(p.volumen).replace(".", ",")}`);
  }
  if (p.gueltig) {
    ist.gueltig = gueltig;
    soll.gueltig = true;
    if (!gueltig) fehler.push("ungültig");
  }
  if (fehler.length) throw new PruefFehler(`Prüfung: ${fehler.join(" · ")} (Toleranz ${String(mm(tol)).replace(".", ",")} mm)`, ist, soll);
}

// messen mit Soll: abstand, mitte, winkel (± 0,01°), wand, durchmesser – Aliase in den Zielen gelten
const WINKEL_TOL = 0.01;
async function messungPruefen(p: Extract<StapelSchritt, { pruefe: unknown }>["pruefe"], al: Aliase, kx: FernKontext, ist: Record<string, unknown>, soll: Record<string, unknown>, fehler: string[]): Promise<void> {
  const r = await messenRechnen(aliaseTief(p.messen!, al), kx);
  const tol = p.toleranz ?? HUELLE_TOL;
  for (const was of ["abstand", "mitte", "winkel", "wand", "durchmesser"] as const) {
    const s = p[was];
    if (s === undefined) continue;
    const i = messWert(r, was);
    ist[was] = i === undefined ? null : was === "winkel" ? Math.round(i * 100) / 100 : mm(i);
    soll[was] = s;
    const t = was === "winkel" ? WINKEL_TOL : tol;
    if (i === undefined) fehler.push(`${was}: diese Messung liefert keinen Wert`);
    else if (!(Math.abs(i - s) <= t)) fehler.push(`${was} ist ${String(ist[was]).replace(".", ",")}, soll ${String(s).replace(".", ",")}`);
  }
}

class PruefFehler extends Error {
  readonly ist: unknown;
  readonly soll: unknown;
  constructor(text: string, ist: unknown, soll: unknown) {
    super(text);
    this.ist = ist;
    this.soll = soll;
  }
}

export async function schrittAusfuehren(s: StapelSchritt, al: Aliase, kx: FernKontext, letzte: readonly string[], opt: StapelOptionen = {}): Promise<SchrittWirkung> {
  if ("befehl" in s) {
    const r = await befehlAusfuehrenFern({ id: s.befehl, ...(s.rezept && { rezept: s.rezept }), ...(s.name !== undefined ? { name: s.name } : opt.aliasNamen && s.als ? { name: s.als.slice(1) } : {}), ...(s.parameter && { parameter: aliaseTief(s.parameter, al) }), ...(s.antworten && { antworten: s.antworten.map((a) => antwortAufloesen(a, al)) }), ...(s.auswahl && { auswahl: auswahlAufloesen(s.auswahl, al) }) }, kx);
    return { neu: r.neu, geaendert: r.geaendert, daten:r.daten };
  }
  if ("objekt" in s) {
    const o = s.objekt;
    const an = o.ausrichten?.an;
    const r = await objektAendernFern({ ...o, ids: o.ids.map((x) => al.aufloesen(x)), ...(o.ausrichten && an !== undefined && an !== "ursprung" && { ausrichten: { ...o.ausrichten, an: al.aufloesen(an) } }) }, kx);
    return { neu: [], geaendert: [...(r as { geaendert: string[] }).geaendert] };
  }
  if ("erzeuger" in s) return erzeugerAnlegen(s.erzeuger, kx, opt);
  if ("setzen" in s) {
    const r = await erzeugerSetzenFern({ id: objektId(al.aufloesen(s.setzen.id)), parameter: s.setzen.parameter }, kx);
    return { neu: [], geaendert: r.geaendert };
  }
  const ids = s.pruefe.objekt !== undefined ? [objektId(al.aufloesen(s.pruefe.objekt))] : letzte;
  await pruefen(s.pruefe, ids, al, kx);
  return { neu: [], geaendert: [], pruefung: true };
}

// ── Stapel ───────────────────────────────────────────────────────────────────────────────────────────────

// Für Rezepte (fern/methoden-rezept.ts): derselbe Stapel mit drei Zusätzen
export interface StapelOptionen {
  // Objekte, die ein Schritt mit als anlegt, heißen wie ihr Alias (ohne $) – daraus werden die Rollen der Werkzeugkörper
  aliasNamen?: boolean;
  // Nach dem letzten Schritt, vor Probelauf-Zurücksetzen und Zusammenfassen. Wirft sie, wird wie bei einem fehlgeschlagenen
  // Schritt zurückgesetzt (Index = Zahl der Schritte).
  nach?: (c: { al: Aliase; kx: FernKontext; vorher: Zustand }) => Promise<void>;
  // Das Zusammenfassen und das Zurücksetzen gehören dem Nutzer (sein Abspielen im Panel): keine Sperre durch „Der Nutzer hat
  // übernommen“
  herkunft?: { quelle: "nutzer" } | { quelle: "fern"; client: string };
  auchNutzerZurueck?: boolean;
  // Rezept abspielen: Zwischenobjekte bleiben nie – auch ein Abbruch durch den Nutzer (Esc, neuer Befehl) setzt ganz zurück
  rezept?: boolean;
  // Nur mit pruefen: diese Objekte sind während der Probe ausgeblendet (innerhalb der Marke, das Zurücksetzen nimmt es mit) –
  // die Probe einer Aufnahme trifft sonst per Auto-Boolean ihre eigenen, deckungsgleichen Ergebnisse
  ausblenden?: ReadonlySet<string>;
}

export async function stapelAusfuehren(p: Params<"stapel.ausfuehren">, kxRoh: FernKontext, opt: StapelOptionen = {}): Promise<StapelErgebnis | BefehlKurz> {
  standPruefen(p.erwarteterStand);
  if (p.warteBisFrei) await bisNutzerFertig(p.warteBisFrei, kxRoh.signal);
  standPruefen(p.erwarteterStand);
  befehlFrei("Ein Stapel");
  if (p.schritte.length > PARAM_GRENZEN.stapelSchritte) throw new FernFehler("zu_gross", `Höchstens ${PARAM_GRENZEN.stapelSchritte} Schritte`, { grenze: PARAM_GRENZEN.stapelSchritte });
  // Eigene Frist (zeitlimitS) und der Abbruch des Transports in einem Signal
  const c = new AbortController();
  let eigeneFrist = false;
  const weiter = () => c.abort(kxRoh.signal.reason instanceof Abbruch ? kxRoh.signal.reason : new Abbruch("client"));
  if (kxRoh.signal.aborted) weiter();
  else kxRoh.signal.addEventListener("abort", weiter, { once: true });
  const zeitlimitS = p.zeitlimitS ?? STANDARD_ZEITLIMIT_S;
  const uhr = setTimeout(() => {
    if (c.signal.aborted) return;
    eigeneFrist = true;
    c.abort(new Abbruch("zeitlimit"));
  }, zeitlimitS * 1000);
  const kx: FernKontext = { ...kxRoh, signal: c.signal };
  const n = p.schritte.length;
  const name = p.name ?? `${clientAnzeige(kx.client.name)}: ${n} ${n === 1 ? "Schritt" : "Schritte"}`;
  const al = new Aliase(p.aliase);
  let vorher: Zustand = zustand.peek();
  // Ein Ablauf (marken.ts), gleich wer den Stapel startet: bis er zu Ende ist, sichert der Autosave keinen Stand, den er noch
  // verwirft – auch beim eigenen Abspielen eines Rezepts durch den Nutzer, das ohne Fern-Aufruf läuft
  const m = ablaufBeginnen(name, { kx, auchNutzer: opt.auchNutzerZurueck });
  const daten: Record<string, unknown> = {};
  const pruefungen: { index: number; ok: boolean }[] = [];
  const warnungen: string[] = [];
  let letzte: string[] = [];
  let i = 0;
  let abschlussSchritte = 0; // Schritte des Abschlusses (opt.nach): gehören zum Stapel, auch mit Herkunft „nutzer“
  let leerSchritt = 0; // Rezept: der Schritt, der die Auswahl leert
  try {
    try {
      // Rezept: ohne eigene auswahl erbt kein Schritt die Auswahl des Nutzers (abgeschlossen auch lesend) – innerhalb der Marke, das
      // Zusammenfassen bzw. Zurücksetzen nimmt es mit; abbilden stellt die Auswahl von vorher wieder her
      const aus = p.pruefen && opt.ausblenden?.size ? opt.ausblenden : null;
      if (opt.rezept && (vorher.auswahl.objekte.length || vorher.auswahl.teile.length || aus)) {
        leerSchritt = 1; // zählt wie der Abschluss nicht als „Der Nutzer hat zwischendurch gearbeitet“
        const sz = zustand.peek().szene;
        const szene = aus ? { ...sz, objekte: new Map([...sz.objekte].map(([id, o]) => [id, aus.has(id) ? ({ ...o, sichtbar: false } as SzObjekt) : o])) } : sz;
        mitHerkunft(opt.herkunft ?? fernHerkunft(kx), () => uebernehmen(name, { szene, auswahl: { objekte: [], teile: [] } }, true));
        // Der Abschluss vergleicht gegen die Szene mit ausgeblendeten Objekten (sie gehören nicht zum Rezept); die Auswahl bleibt die von vorher
        if (aus) vorher = { ...vorher, szene: zustand.peek().szene };
      }
      for (; i < n; i++) {
        const s = p.schritte[i]!;
        c.signal.throwIfAborted();
        kx.fortschritt?.(i / n, `Schritt ${i + 1}/${n}: ${schrittText(s)}`);
        // Pause hält hier an, die Leiste zeigt „Stapel i/n“, das Budget gilt je Schritt
        await kx.live?.schritt({ text: schrittText(s), index: i, von: n, notiz: s.notiz, name });
        const w = await schrittAusfuehren(s, al, teilFortschritt(kx, i / n, (i + 1) / n), letzte, opt);
        if (w.daten) Object.assign(daten,w.daten);
        if (w.pruefung) {
          pruefungen.push({ index: i, ok: true });
          continue;
        }
        letzte = [...w.neu, ...w.geaendert];
        const als = "befehl" in s ? s.als : "erzeuger" in s ? s.erzeuger.als : undefined;
        if (als && !al.vergeben(als, w.neu, w.geaendert, zustand.peek().szene.objekte)) warnungen.push(`Schritt ${i + 1}: ${als} nicht vergeben – nichts angelegt oder geändert`);
      }
    } catch (e) {
      throw stapelFehler(e, i, p, m, kx, eigeneFrist, zeitlimitS, opt);
    }
    if (opt.nach) {
      // Der Abschluss (Rezept abbilden) gehört zum Stapel: scheitert er, wird wie bei einem Schritt zurückgesetzt
      i = n;
      const vorAbschluss = schritteSeitMarke(m)?.length ?? 0;
      try {
        await opt.nach({ al, kx, vorher });
        abschlussSchritte = Math.max(0, (schritteSeitMarke(m)?.length ?? 0) - vorAbschluss);
      } catch (e) {
        throw stapelFehler(e, i, p, m, kx, eigeneFrist, zeitlimitS, opt);
      }
    }
    kx.fortschritt?.(1, `${n}/${n} Schritte`);
    // Ergebnis gegen den Zustand vor dem Stapel – vor einem Probelauf-Zurücksetzen (danach gäbe es die Objekte nicht mehr)
    const szene = zustand.peek().szene;
    const d = unterschied(vorher.szene, szene);
    // kurz und ids haben die Form der Kurzantwort (StapelKurz) – ids nur mit Ids statt Objekten
    const kurz = p.ausgabe === "kurz" || p.ausgabe === "ids";
    const objekte = kurz ? null : [...d.neu, ...d.geaendert].map((id) => objektBild(szene.objekte.get(id)!));
    const neuKurz = p.ausgabe === "kurz" ? await objekteKurz(d.neu.map((id) => szene.objekte.get(id)!)) : null;
    const geaendertKurz = p.ausgabe === "kurz" ? await objekteKurz(d.geaendert.map((id) => szene.objekte.get(id)!)) : null;
    let zusammengefasst = false;
    if (p.pruefen) {
      const r = schritteSeitMarke(m)?.length ? zurueckZurMarke(m, kx, opt.auchNutzerZurueck) : ({ ok: true } as const);
      warnungen.push(r.ok ? "Probelauf – zurückgesetzt, nichts übernommen" : `Probelauf nicht zurückgesetzt: ${r.grund} – die Schritte bleiben`);
    } else if (p.einSchritt !== false) {
      const seit = schritteSeitMarke(m);
      const seine = seit?.slice(leerSchritt, seit.length - abschlussSchritte).filter((e) => e.quelle === "nutzer") ?? null;
      if (seine === null || seine.length) warnungen.push("Der Nutzer hat zwischendurch gearbeitet – die Schritte stehen einzeln im Verlauf");
      else zusammengefasst = mitHerkunft(opt.herkunft ?? { quelle: "fern", client: kx.client.name }, () => markeZusammenfassen(m, name));
    }
    const aliase = Object.fromEntries(al.tabelle);
    const st = stand.peek();
    if (!kurz)
      return { ok: true, name, schritte: n, ...(p.pruefen && { probelauf: true as const }), zusammengefasst, neu: d.neu, geaendert: d.geaendert, entfernt: d.entfernt, objekte: objekte!, aliase, pruefungen, warnungen, stand: st };
    return {
      ok: true,
      befehl: "stapel",
      ...(Object.keys(daten).length && {daten}),
      status: "fertig",
      schritt: name,
      stand: st,
      neu: p.ausgabe === "ids" ? d.neu : neuKurz!,
      geaendert: p.ausgabe === "ids" ? d.geaendert : geaendertKurz!,
      entfernt: d.entfernt,
      schritte: n,
      ...(p.pruefen && { probelauf: true as const }),
      ...(!zusammengefasst && !p.pruefen && p.einSchritt !== false && { zusammengefasst: false }),
      ...(Object.keys(aliase).length && { aliase }),
      ...(pruefungen.length && { pruefungen }),
      ...(warnungen.length && { warnungen }),
    };
  } finally {
    clearTimeout(uhr);
    kxRoh.signal.removeEventListener("abort", weiter);
    ablaufBeenden(m);
  }
}

// Ein Schritt scheiterte (oder der Aufruf wurde abgebrochen): zurück zur Marke, außer der Nutzer hat übernommen
// bzw. beiFehler „stoppen“ – dann bleibt das Angewendete (als ein Schritt, wenn nichts vom Nutzer dazwischen liegt)
function stapelFehler(e: unknown, index: number, p: Params<"stapel.ausfuehren">, m: Marke, kx: FernKontext, eigeneFrist: boolean, zeitlimitS: number, opt: StapelOptionen): FernFehler {
  const s = p.schritte[Math.min(index, p.schritte.length - 1)]!;
  const fb: { kuerzel: string; text: string; daten?: Record<string, unknown> } = e instanceof PruefFehler ? { kuerzel: "pruefe", text: e.message } : fehlerBild(e, kx.signal);
  const daten = fb.daten ?? {};
  const nutzerBrach = fb.kuerzel === "abgebrochen" && DURCH_NUTZER.has(String(daten.durch));
  const durchNutzer = nutzerBrach && !opt.rezept;
  const gestoppt = fb.kuerzel === "abgebrochen" && daten.durch === DURCH_STOPP;
  const seit = schritteSeitMarke(m);
  const angewendet = p.schritte.slice(0, index).filter((x) => !("pruefe" in x)).length;
  let zurueckgesetzt = false;
  let grund: string | undefined;
  if (seit === null) grund = "Der Nutzer hat bis vor den Stapel zurückgenommen";
  else if (!seit.length) zurueckgesetzt = true; // nichts geschehen: der Zustand ist der von vorher
  else if (durchNutzer) grund = "Der Nutzer hat übernommen (abgebrochen)";
  else if (p.beiFehler === "stoppen" && !gestoppt) {
    grund = "beiFehler: stoppen";
    if (p.einSchritt !== false && !seit.some((x) => x.quelle === "nutzer")) mitHerkunft(opt.herkunft ?? fernHerkunft(kx), () => markeZusammenfassen(m, `${p.name ?? "Stapel"} (bis Schritt ${index})`));
  } else {
    // Auch beim Rezept nie über die Schritte des Nutzers von zwischendurch hinweg (z. B. während einer Pause) – nur sein eigenes
    // Abspielen (auchNutzerZurueck) nimmt seine Herkunft mit
    const r = zurueckZurMarke(m, kx, opt.auchNutzerZurueck);
    zurueckgesetzt = r.ok;
    if (!r.ok) grund = r.grund;
  }
  const nichtGelaufen = p.schritte.length - index - 1;
  const folge = zurueckgesetzt ? "alles zurückgesetzt" : `nicht zurückgesetzt (${grund}) – ${angewendet} Schritt(e) bleiben`;
  const basis = {
    index,
    befehl: "befehl" in s ? s.befehl : schrittArt(s),
    kuerzel: fb.kuerzel,
    text: fb.text,
    ...(daten.anforderung !== undefined && { anforderung: daten.anforderung }),
    zurueckgesetzt,
    ...(grund && { grund }),
    angewendet: zurueckgesetzt ? 0 : angewendet,
    nichtGelaufen: Math.max(0, nichtGelaufen),
    stand: stand.peek(),
    ...(e instanceof PruefFehler && { ist: e.ist, soll: e.soll }),
  };
  if (opt.rezept && nutzerBrach) return new FernFehler("abgebrochen", zurueckgesetzt ? "Abspielen abgebrochen – nichts geändert" : `Abspielen abgebrochen – ${folge}`, { durch: String(daten.durch), ausgang: zurueckgesetzt ? "abgebrochen" : "unbekannt", ...basis });
  // Abbruch des Aufrufs (Transport, eigene Frist): so melden, dass der Transport den Ausgang kennt
  if (kx.signal.aborted && !durchNutzer) {
    const ausgang = zurueckgesetzt ? "abgebrochen" : "unbekannt";
    if (eigeneFrist) return new FernFehler("zeitlimit", `Stapel nach ${zeitlimitS} s abgebrochen (Schritt ${index + 1}) – ${folge}`, { ms: zeitlimitS * 1000, ausgang, ...basis });
    return new FernFehler("abgebrochen", `Stapel abgebrochen (Schritt ${index + 1}) – ${folge}`, { durch: String(daten.durch ?? "client"), ausgang, ...basis });
  }
  // Nach den Schritten (opt.nach, z. B. Rezept abbilden): kein Schritt, der schuld wäre
  if (index >= p.schritte.length) return new FernFehler("stapel_fehler", `${fb.text} – ${folge}`, { ...basis, index: p.schritte.length, befehl: "abschluss" });
  return new FernFehler("stapel_fehler", `Schritt ${index + 1} (${schrittText(s)}): ${fb.text} – ${folge}`, basis);
}

let angemeldet = false;
// Einmal (app/fernsteuerung.ts, nach methodenSzeneAnmelden und methodenBefehlAnmelden): objekt.aendern und stapel
export function methodenStapelAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("objekt.aendern", (p, kx) => objektAendernFern(p, kx) as never);
  methodeAnmelden("erzeuger.schema", (p) => {
    const o = p.id ? zustand.peek().szene.objekte.get(objektId(p.id)) : undefined;
    const art = o && "erzeuger" in o ? o.erzeuger?.art : p.art;
    if (p.id && !art) throw new FernFehler("verboten", "Objekt hat keinen Erzeuger");
    if (art === "rezept") return { erzeuger: rezeptSchemaBild(o) };
    const erzeuger = erzeugerSchemaBild(art);
    if (o) for (const e of erzeuger) e.rollen = rollenLesen(o).map((r) => r.name);
    return { erzeuger };
  });
  methodeAnmelden("erzeuger.anlegen", async (p, kx) => {
    if (p.art === "rezept") throw new FernFehler("verboten", "Rezept-Teile entstehen mit rezept.anlegen (formwerk_rezept), nicht als Erzeuger", { stattdessen: "rezept.anlegen" });
    const parameter = erzeugerParameter(p.art, p.parameter ?? {});
    const schritte: Params<"stapel.ausfuehren">["schritte"] = [{ erzeuger: { art: p.art, parameter, ablage:p.ablage, name: p.name, als: p.als ?? "$neu" } }];

    return await stapelAusfuehren({ schritte, name: p.name ?? p.art, pruefen: p.pruefen, ausgabe: p.ausgabe ?? "kurz" }, kx) as never;
  });
  methodeAnmelden("stapel.ausfuehren", (p, kx) => stapelAusfuehren(p, kx) as never);
}
