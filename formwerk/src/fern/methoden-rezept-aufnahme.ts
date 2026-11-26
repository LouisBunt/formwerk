// Rezept aufnehmen: `rezept.aufnehmen {name, parameter}` – danach zeichnet Formwerk die ändernden Aufrufe DIESES
// Clients (befehl, stapel, objekt, erzeuger) mit ihren Argumenten auf; ${…} wird beim Ausführen schon ausgewertet (mit den
// Startwerten), gespeichert wird der unausgewertete Schritt. `rezept.beenden {ergebnis, verwerfen?}` macht daraus das
// Rezept: die Ergebnisobjekte werden Rezept-Teile, Zwischenobjekte verschwinden, alles ein Verlaufsschritt „Rezept ‚Name‘“.
// Eigene Schritte des Nutzers gehören nicht dazu. Objekte der Aufnahme heißen im Rezept $Alias (als, sonst automatisch $o1 …;
// ohne eigenen Namen merkt sich der Schritt den Namen, den das Objekt hatte – darum stimmen die Rollen-Präfixe der
// Werkzeugkörper beim späteren Abspielen). Tags werden Rollen bzw. Abfragen (rezept-bezug.ts); ein fremdes Objekt wird
// vor dem Aufruf abgelehnt, nichts ändert sich.

import { effect, signal } from "@preact/signals";
import { type Marke, markeLoesen, markeSetzen, markeZusammenfassen, mitHerkunft, schritteSeitMarke, stand as standSignal, uebernehmen, zustand } from "../app/zustand.ts";
import { Rezept, REZEPT_GRENZEN, REZEPT_VERSION, type RezeptParameter, startWerte } from "../daten/rezept.ts";
import { befehlErlaubt, REZEPT_ERZEUGER_NICHT, rezeptPruefen, RezeptFehler, werteBilden } from "../rezepte/auswerten.ts";
import { wertAuswerten } from "../rezepte/ausdruck.ts";
import { rezepteVon } from "../rezepte/zugriff.ts";
import type { Szene } from "../szene/szene.ts";
import { neueId, unterschied } from "../szene/szene.ts";
import { Abbruch, meldung } from "../befehle/rahmen.ts";
import { abbilden, abspielen, alsFernFehler, nutzerKontext, parameterDefinitionen } from "./methoden-rezept.ts";
import { ereignisMelden } from "./ereignisse.ts";
import { fernHerkunft } from "./marken.ts";
import { befehlFrei, objektRef } from "./methoden-szene.ts";
import type { Params, RezeptBild } from "./protokoll.ts";
import { erzeugerAnlegenSchritt, erzeugerSetzenSchritt, befehlSchritt, objektSchritt, stapelSchritte, type Umschreiber } from "./rezept-schritt.ts";
import { aufrufHakenSetzen, clientAnzeige, FernFehler, type FernKontext, fehlerBild, fernClients, methodeAnmelden } from "./verteiler.ts";

type Roh = Record<string, unknown>;

interface Aufnahme {
  clientId: number;
  client: string;
  name: string;
  parameter: RezeptParameter[];
  werte: Record<string, number>;
  marke: Marke;
  vorher: Szene; // Szene beim Start – was danach neu ist, gehört der Aufnahme
  schritte: Roh[];
  karte: Map<string, string>; // Objekt-Id → Alias im Rezept
  zaehler: number;
  warnungen: string[];
  beruehrt: Set<string>; // Namen vorhandener Objekte, die ein aufgezeichneter Aufruf verändert hat (gehört nicht ins Rezept)
  davor: Szene | null; // Szene vor dem laufenden Aufruf
  // der Schritt zum laufenden Aufruf (in vor gebaut, in nach übernommen)
  offen: { schritte: Roh[]; als?: string; auto?: boolean; methode: string } | null;
  verbunden?: boolean; // der Client stand schon in der Liste der Verbindungen (fernClients) – verschwindet er, endet die Aufnahme
}
let aufnahme: Aufnahme | null = null;

// Für die Leiste „● Aufnahme“
export const aufnahmeStatus = signal<{ name: string; schritte: number; client: string } | null>(null);
const meldeStatus = () => {
  aufnahmeStatus.value = aufnahme ? { name: aufnahme.name, schritte: aufnahme.schritte.length, client: aufnahme.client } : null;
};
const stand = () => standSignal.peek();

const ERLAUBT_NICHT = new Set(["verlauf.rueckgaengig", "verlauf.wiederholen", "verlauf.springen", "verlauf.zuruecksetzen", "projekt.neu", "projekt.oeffnen", "projekt.wiederherstellen", "projekt.einfuegen", "datei.importieren"]);
const AUFGEZEICHNET = new Set(["befehl.ausfuehren", "stapel.ausfuehren", "objekt.aendern", "erzeuger.anlegen", "erzeuger.setzen"]);

// ── Starten und Beenden ──────────────────────────────────────────────────────────────────────────────────

export async function rezeptAufnehmenFern(p: Params<"rezept.aufnehmen">, kx: FernKontext): Promise<RezeptBild> {
  befehlFrei("rezept.aufnehmen");
  try {
    if (aufnahme) throw new FernFehler("belegt", `Eine Aufnahme („${aufnahme.name}“, ${aufnahme.client}) läuft schon – erst rezept.beenden`, { client: aufnahme.client });
    const szene = zustand.peek().szene;
    if (rezepteVon(szene).some((r) => r.name === p.name)) throw new FernFehler("params", `Rezept „${p.name}“ gibt es schon – rezept.aendern oder ein anderer Name`, { probleme: [{ pfad: "name", text: "gibt es schon" }] });
    const parameter = parameterDefinitionen(p.parameter);
    const marke = markeSetzen({ name: `Rezept ‚${p.name}‘`, dauerMs: 6 * 3600 * 1000 });
    aufnahme = { clientId: kx.client.id, client: clientAnzeige(kx.client.name), name: p.name, parameter, werte: startWerte({ parameter }), marke, vorher: szene, schritte: [], karte: new Map(), zaehler: 0, warnungen: [], beruehrt: new Set(), davor: null, offen: null, verbunden: fernClients.peek().some((c) => c.id === kx.client.id) };
    meldeStatus();
    return { ok: true, aktion: "aufnehmen", aufnahme: { name: p.name, parameter: parameter.map((q) => q.name) }, stand: stand() } as RezeptBild;
  } catch (e) {
    throw alsFernFehler(e);
  }
}

function aufnahmeLoesen() {
  if (aufnahme) markeLoesen(aufnahme.marke);
  aufnahme = null;
  meldeStatus();
}

// vomNutzer: der Nutzer beendet die Aufnahme selbst (Knopf in der Leiste, aufnahmeBeendenNutzer) – der Schritt gehört
// dann ihm. Nur ein Beenden zugleich (sein Knopf und Claudes rezept.beenden könnten sich sonst überholen); solange es läuft,
// nimmt die Aufnahme keine weiteren Schritte an (vorAufruf).
let beendetGerade = false;
export async function rezeptBeendenFern(p: Params<"rezept.beenden">, kx: FernKontext, vomNutzer = false): Promise<RezeptBild> {
  if (aufnahme && beendetGerade) throw new FernFehler("belegt", `Die Aufnahme „${aufnahme.name}“ wird gerade beendet`, { client: aufnahme.client });
  beendetGerade = true;
  try {
    return await beendenIntern(p, kx, vomNutzer);
  } finally {
    beendetGerade = false;
  }
}
async function beendenIntern(p: Params<"rezept.beenden">, kx: FernKontext, vomNutzer: boolean): Promise<RezeptBild> {
  if (!aufnahme) throw new FernFehler("nicht_gefunden", "Es läuft keine Aufnahme – rezept.aufnehmen {name, parameter} startet eine", { was: "aufnahme" });
  const a = aufnahme;
  const herkunft = vomNutzer ? { quelle: "nutzer" as const } : fernHerkunft(kx);
  if (!vomNutzer && a.clientId !== kx.client.id) throw new FernFehler("verboten", `Die Aufnahme „${a.name}“ gehört ${a.client} – nur sie kann sie beenden`, { client: a.client });
  if (p.verwerfen) {
    aufnahmeLoesen();
    return { ok: true, aktion: "beenden", verworfen: true, stand: stand() } as RezeptBild;
  }
  befehlFrei("rezept.beenden");
  try {
    const ergebnis = p.ergebnis?.length ? p.ergebnis : a.schritte.length ? [letzterAlias(a)].filter((x): x is string => !!x) : [];
    if (!ergebnis.length) throw new FernFehler("params", "ergebnis fehlt – die Aliase der Ergebnisobjekte, z. B. [\"$halter\"]", { probleme: [{ pfad: "ergebnis", text: "angeben" }] });
    if (!a.schritte.length) throw new FernFehler("params", "Nichts aufgezeichnet – erst mit formwerk_befehl, formwerk_stapel … arbeiten", {});
    const seit = schritteSeitMarke(a.marke);
    if (seit === null) throw new FernFehler("verboten", "Der Nutzer hat bis vor die Aufnahme zurückgenommen oder ein anderes Projekt geöffnet – die Aufnahme ist hinfällig (rezept.beenden {verwerfen: true})");
    const rezept = Rezept.parse({
      id: neueId("r"),
      name: a.name,
      version: REZEPT_VERSION,
      parameter: a.parameter,
      schritte: a.schritte,
      ergebnis,
      quelle: { client: a.client, datum: new Date().toISOString() },
    });
    try {
      rezeptPruefen(rezept);
    } catch (e) {
      if (e instanceof RezeptFehler) throw alsFernFehler(e);
      throw e;
    }
    const werte = werteBilden(rezept, {});
    // Zur Probe abspielen (Startwerte, alles zurückgesetzt): was so nicht läuft, wird nicht gespeichert – die Aufnahme bleibt
    // Die Ergebnisse der Aufnahme sind dabei ausgeblendet (sonst vereinte ein Auto-Boolean die Probe mit ihnen), die Probe
    // steht nicht in der Live-Leiste und spielt nichts vor. Abbrüche (Stopp, Esc, Frist, Transport) gehen unverändert weiter.
    const probe = () => abspielen({ rezept, werte, name: `Probe ‚${rezept.name}‘`, pruefen: true, ausblenden: new Set(a.karte.keys()) }, { ...kx, live: undefined });
    try {
      await (kx.live ? kx.live.still(probe) : probe());
    } catch (e) {
      if (e instanceof Abbruch || kx.signal.aborted || (e instanceof FernFehler && (PROBE_DURCHREICHEN.has(e.kuerzel) || PROBE_DURCHREICHEN.has(String(e.daten?.kuerzel))))) throw e;
      const f = e instanceof FernFehler ? e : null;
      const index = typeof f?.daten?.index === "number" ? (f.daten.index as number) : undefined;
      const text = typeof f?.daten?.text === "string" ? (f.daten.text as string) : e instanceof Error ? e.message : String(e);
      const wo = index !== undefined && index < rezept.schritte.length ? `Schritt ${index + 1}` : "Abschluss";
      throw new FernFehler("params", `Aufnahme „${a.name}“ lässt sich nicht abspielen (${wo}: ${text}) – nichts gespeichert; den Schritt mit auswahl/Bezug wiederholen oder rezept.beenden {verwerfen: true}`, { probleme: [{ pfad: index !== undefined && index < rezept.schritte.length ? `schritte[${index}]` : "ergebnis", text }] });
    }
    // Die Ergebnisse: Alias → Objekt der Aufnahme
    const jetzt = zustand.peek();
    const alias = new Map([...a.karte].map(([id, al]) => [al, id]));
    const objekte = ergebnis.map((al) => {
      const id = alias.get(al);
      const o = id ? jetzt.szene.objekte.get(id) : undefined;
      if (!o) throw new FernFehler("nicht_gefunden", `Ergebnis ${al} ist kein Objekt dieser Aufnahme (oder nicht mehr da) – bekannt: ${[...alias.keys()].slice(0, 8).join(", ") || "keins"}`, { was: "objekt", id: al });
      if (o.art !== "koerper") throw new FernFehler("params", `Ergebnis ${al} ist kein Körper (${o.art}) – Rezepte liefern Körper`, { probleme: [{ pfad: "ergebnis", text: "kein Körper" }] });
      return o;
    });
    if (a.beruehrt.size) throw new FernFehler("befehl_fehler", `Die Aufnahme hat ${[...a.beruehrt].slice(0, 3).map((n) => `„${n}“`).join(", ")} verändert, das nicht dazugehört – ein Rezept bleibt in sich (Boolean „neu“ statt „auto“ nehmen); rezept.beenden {verwerfen: true} bricht ab`, { text: "Aufnahme griff auf fremde Objekte zu", fremd: [...a.beruehrt] });
    const abgebildet = await abbilden({ vorher: a.vorher, jetzt, ergebnis: objekte, rezept, werte, liste: [...rezepteVon(jetzt.szene), rezept], nurDiese: new Set(a.karte.keys()), fremdGeprueft: true });
    const m = a.marke;
    const nutzer = schritteSeitMarke(m)?.some((e) => e.quelle === "nutzer") ?? false;
    const warnungen = [...a.warnungen, ...abgebildet.warnungen];
    mitHerkunft(herkunft, () => uebernehmen(`Rezept ‚${rezept.name}‘`, abgebildet.zustand));
    if (!nutzer) mitHerkunft(herkunft, () => markeZusammenfassen(m, `Rezept ‚${rezept.name}‘`));
    else warnungen.push("Der Nutzer hat zwischendurch gearbeitet – die Schritte stehen einzeln im Verlauf");
    const szene = zustand.peek().szene;
    const kurz = abgebildet.ids.map((id) => szene.objekte.get(id)!).filter(Boolean);
    const { objekteKurz } = await import("./kurzform.ts");
    aufnahmeLoesen();
    return { ok: true, aktion: "beenden", rezept: { id: rezept.id, name: rezept.name }, werte, objekte: await objekteKurz(kurz), schritte: rezept.schritte.length, ...(warnungen.length && { warnungen }), stand: stand() } as RezeptBild;
  } catch (e) {
    throw alsFernFehler(e);
  }
}

// ── Der Nutzer beendet die Aufnahme (Knopf „Aufnahme beenden“, RezeptRegal.tsx) ──────────────────────────
// speichern: wie rezept.beenden ohne ergebnis – das zuletzt angelegte Objekt wird das Rezept-Teil, eine Probe läuft vorher;
// sonst verwerfen (nichts gespeichert, die Objekte bleiben stehen). Der aufnehmende Client erfährt es über ereignisse.warten
// und beim nächsten Aufruf (dann läuft keine Aufnahme mehr). Rückgabe: die Meldung (auch bei Fehler: dann läuft sie weiter).
export const aufnahmeBeendetNutzer = signal(false); // läuft gerade (Knöpfe aus)
export async function aufnahmeBeendenNutzer(speichern: boolean): Promise<{ ok: boolean; text: string }> {
  const a = aufnahme;
  if (!a) return { ok: false, text: "Es läuft keine Aufnahme" };
  if (aufnahmeBeendetNutzer.peek()) return { ok: false, text: "Die Aufnahme wird gerade beendet" };
  aufnahmeBeendetNutzer.value = true;
  try {
    const r = await rezeptBeendenFern({ ...(!speichern && { verwerfen: true }) } as Params<"rezept.beenden">, nutzerKontext(), true);
    const text = speichern ? `Rezept ‚${a.name}‘ gespeichert – ${(r as { schritte?: number }).schritte ?? a.schritte.length} Schritte, das Teil steht unter REZEPTE` : `Aufnahme „${a.name}“ verworfen – nichts gespeichert, die Objekte bleiben stehen`;
    ereignisMelden("live", "nutzer", speichern ? `Der Nutzer hat die Aufnahme „${a.name}“ beendet (gespeichert)` : `Der Nutzer hat die Aufnahme „${a.name}“ verworfen`, { client: a.client });
    meldung.value = { text, art: "info" };
    return { ok: true, text };
  } catch (e) {
    const text = `Aufnahme beenden: ${fehlerBild(alsFernFehler(e)).text}`;
    meldung.value = { text, art: "fehler" };
    return { ok: false, text };
  } finally {
    aufnahmeBeendetNutzer.value = false;
  }
}

const letzterAlias = (a: Aufnahme): string | undefined => {
  for (const s of [...a.schritte].reverse()) {
    const als = typeof s.als === "string" ? s.als : (s.erzeuger as { als?: string } | undefined)?.als;
    if (als) return als;
  }
  return undefined;
};

// ── Die Haken ────────────────────────────────────────────────────────────────────────────────────────────

function umschreiber(a: Aufnahme): Umschreiber {
  return {
    warnungen: a.warnungen,
    alias(ref) {
      const o = objektRef(ref);
      const al = a.karte.get(o.id);
      if (!al) throw new FernFehler("params", `Aufnahme „${a.name}“: „${o.name}“ gehört nicht dazu – ein Rezept greift nur auf Objekte zu, die es selbst anlegt (erst mit als in einem aufgezeichneten Schritt anlegen)`, { probleme: [{ pfad: "objekt", text: `${o.name} gehört nicht zur Aufnahme` }] });
      return al;
    },
  };
}

// Vor dem Ausführen: Schritt bauen (mit Zustand von vorher), Ausdrücke auswerten, bei Anlegern ein Alias mitgeben
async function vorAufruf(methode: string, params: unknown, kx: FernKontext): Promise<unknown> {
  const a = aufnahme;
  if (!a || kx.client.id !== a.clientId) return params;
  if (beendetGerade && AUFGEZEICHNET.has(methode)) throw new FernFehler("belegt", `Die Aufnahme „${a.name}“ wird gerade beendet – danach erneut`, { client: a.client });
  if (ERLAUBT_NICHT.has(methode)) throw new FernFehler("verboten", `Während der Aufnahme „${a.name}“ geht ${methode} nicht – rezept.beenden {verwerfen: true} bricht sie ab`, { stattdessen: "rezept.beenden" });
  if (!AUFGEZEICHNET.has(methode)) return params;
  const p = params as Roh;
  a.offen = null;
  a.davor = zustand.peek().szene;
  // Befehle, die ein Rezept nicht darf (Dateien, Verlauf, Ansicht …), gar nicht erst ausführen – nichts ändert sich
  const ids = methode === "befehl.ausfuehren" ? [(p as { id?: string }).id] : methode === "stapel.ausfuehren" ? ((p as { schritte?: { befehl?: string }[] }).schritte ?? []).map((x) => x.befehl) : [];
  for (const id of ids) if (typeof id === "string" && !befehlErlaubt(id)) throw new FernFehler("verboten", `Während der Aufnahme „${a.name}“ geht „${id}“ nicht – Rezepte bauen nur Geometrie (keine Dateien, kein Verlauf, keine Ansicht); rezept.beenden {verwerfen: true} bricht ab`, { befehl: id });
  // Erzeuger, die Dateien lesen (bzw. selbst Rezepte sind), ebenso – wie befehleErlaubtPruefen beim Beenden
  const arten = methode === "erzeuger.anlegen" ? [(p as { art?: unknown }).art] : methode === "stapel.ausfuehren" ? ((p as { schritte?: { erzeuger?: { art?: unknown } }[] }).schritte ?? []).map((x) => x.erzeuger?.art) : [];
  for (const art of arten) if (typeof art === "string" && REZEPT_ERZEUGER_NICHT.includes(art)) throw new FernFehler("verboten", `Während der Aufnahme „${a.name}“ geht der Erzeuger „${art}“ nicht – er liest Dateien bzw. ist selbst ein Rezept; rezept.beenden {verwerfen: true} bricht ab`, { erzeuger: art });
  // Die Grenze der Schritte schon vor dem Aufruf (sonst erst beim Beenden)
  const dazu = methode === "stapel.ausfuehren" ? ((p as { schritte?: unknown[] }).schritte ?? []).length : 1;
  if (p.pruefen !== true && a.schritte.length + dazu > REZEPT_GRENZEN.schritte) throw new FernFehler("zu_gross", `Aufnahme „${a.name}“: höchstens ${REZEPT_GRENZEN.schritte} Schritte je Rezept (aufgezeichnet ${a.schritte.length}, dazu ${dazu}) – rezept.beenden`, { grenze: REZEPT_GRENZEN.schritte });
  if (p.pruefen === true) return auswerten(p, a); // Probelauf: nichts bleibt, nichts wird aufgezeichnet
  const u = umschreiber(a);
  let schritte: Roh[];
  let als: string | undefined;
  let auto = false;
  let ausfuehren = p;
  if (methode === "befehl.ausfuehren") {
    const q = p as unknown as Params<"befehl.ausfuehren">;
    if (q.offenLassen) throw new FernFehler("verboten", "Während der Aufnahme geht offenLassen nicht – alle Antworten in einem Aufruf geben", {});
    if (q.rezept !== undefined) throw new FernFehler("verboten", "Während der Aufnahme gibt es kein rezept: uebernehmen/loesen – die Teile der Aufnahme sind noch keine Rezept-Teile", {});
    auto = q.als === undefined;
    als = q.als ?? `$o${a.zaehler + 1}`;
    // Ohne auswahl nimmt der Befehl die aktuelle Auswahl: die gehört in den Schritt (sonst fehlt der Bezug beim Abspielen).
    // Nur Objekte der Aufnahme – ausgeführt wird mit genau dieser Auswahl, wie später beim Abspielen.
    const auswahl = q.auswahl ?? eigeneAuswahl(a);
    const s = await befehlSchritt({ id: q.id, antworten: q.antworten, parameter: q.parameter, ...(auswahl && (auswahl.objekte?.length || auswahl.teile?.length) && { auswahl }), name: q.name, als: q.als ?? als }, u);
    schritte = [s];
    ausfuehren = { ...p, als, ...(auswahl && { auswahl }) };
  } else if (methode === "stapel.ausfuehren") {
    const q = p as unknown as Params<"stapel.ausfuehren">;
    schritte = await stapelSchritte(q, u);
  } else if (methode === "objekt.aendern") {
    schritte = [await objektSchritt(p as unknown as Params<"objekt.aendern">, u)];
  } else if (methode === "erzeuger.anlegen") {
    const q = p as unknown as Params<"erzeuger.anlegen">;
    auto = q.als === undefined;
    als = q.als ?? `$o${a.zaehler + 1}`;
    schritte = [await erzeugerAnlegenSchritt({ ...q, als }, u)];
    ausfuehren = { ...p, als };
  } else {
    schritte = [await erzeugerSetzenSchritt(p as unknown as Params<"erzeuger.setzen">, u)];
  }
  a.offen = { schritte, ...(als && { als }), auto, methode };
  return auswerten(ausfuehren, a);
}

// Die aktuelle Auswahl, beschränkt auf Objekte der Aufnahme (Teile je Objekt und Art zusammengefasst); leer → undefined,
// wenn auch vorher nichts gewählt war
function eigeneAuswahl(a: Aufnahme): Params<"befehl.ausfuehren">["auswahl"] | undefined {
  const z = zustand.peek().auswahl;
  if (!z.objekte.length && !z.teile.length) return undefined;
  const objekte = z.objekte.filter((id) => a.karte.has(id));
  const gruppen = new Map<string, { objekt: string; art: "flaeche" | "kante" | "element"; tags: number[] }>();
  for (const t of z.teile) {
    if (!a.karte.has(t.objekt)) continue;
    const k = `${t.objekt}|${t.art}`;
    const g = gruppen.get(k) ?? { objekt: t.objekt, art: t.art, tags: [] };
    g.tags.push(t.tag as number);
    gruppen.set(k, g);
  }
  return { objekte, teile: [...gruppen.values()] } as Params<"befehl.ausfuehren">["auswahl"];
}

// Fehler der Probe in rezept.beenden, die nichts über das Rezept sagen: unverändert weiterreichen statt „nicht abspielbar“
const PROBE_DURCHREICHEN: ReadonlySet<string> = new Set(["abgebrochen", "gestoppt", "pausiert", "zeitlimit", "belegt", "oberflaeche_neu_geladen", "ueberlastet", "nicht_bereit"]);

// ${…} mit den Startwerten der Aufnahme auswerten (nur in Werten; Schlüssel bleiben)
function auswerten(p: Roh, a: Aufnahme): Roh {
  try {
    return wertAuswerten(p, a.werte);
  } catch (e) {
    throw alsFernFehler(e instanceof Error && e.name === "AusdruckFehler" ? new RezeptFehler("params", `Aufnahme „${a.name}“: ${e.message}`, { probleme: [{ pfad: "parameter", text: e.message }] }) : e);
  }
}

// Nach dem Aufruf: den Schritt übernehmen, Objekte ihren Aliasen zuordnen
function nachAufruf(methode: string, _params: unknown, ergebnis: unknown, kx: FernKontext): void {
  const a = aufnahme;
  if (!a || kx.client.id !== a.clientId || !a.offen || a.offen.methode !== methode) return;
  const offen = a.offen;
  a.offen = null;
  const r = ergebnis as { status?: string; neu?: unknown[]; geaendert?: unknown[]; aliase?: Record<string, string>; probelauf?: boolean } | null;
  if (!r || r.probelauf || r.status === "wartet") return;
  const id = (x: unknown): string | undefined => (typeof x === "string" ? x : (x as { id?: string } | null)?.id);
  const szene = zustand.peek().szene;
  // Aliase aus dem Ergebnis (befehl: {als: id}; stapel: alle Aliase des Stapels)
  const neu = (r.neu ?? []).map(id).filter((x): x is string => !!x);
  const aliase = { ...(r.aliase ?? {}) };
  if (offen.auto && offen.als && !neu.length) delete aliase[offen.als]; // der Schritt behält diesen Alias nicht
  for (const [al, oid] of Object.entries(aliase)) if (szene.objekte.has(oid)) a.karte.set(oid, al);
  // Auto-Alias und Name, wenn ein Schritt etwas angelegt hat
  if (offen.als && offen.schritte.length === 1) {
    const s = offen.schritte[0]!;
    const ziel = "erzeuger" in s ? (s.erzeuger as Roh) : s;
    if (neu.length) {
      if (offen.auto) a.zaehler++;
      const o = szene.objekte.get(neu[0]!);
      if (o && ziel.name === undefined) ziel.name = o.name; // so heißt das Teil beim Abspielen wie jetzt (Rollen-Präfixe)
      a.karte.set(neu[0]!, offen.als);
    } else if (offen.auto) delete ziel.als; // nichts angelegt: der Alias wurde nicht gebraucht
  } else if (methode === "stapel.ausfuehren") {
    for (const oid of neu) if (!a.karte.has(oid)) a.warnungen.push(`Ein Objekt des Stapels hat kein als – spätere Schritte können es nicht ansprechen (${szene.objekte.get(oid)?.name ?? oid})`);
  }
  // Hat der Aufruf Vorhandenes verändert, das nicht zur Aufnahme gehört (Auto-Boolean …)? Dann kann das Rezept nicht enden.
  if (a.davor) {
    const d = unterschied(a.davor, szene);
    for (const oid of [...d.geaendert, ...d.entfernt]) if (!a.karte.has(oid) && a.vorher.objekte.has(oid)) a.beruehrt.add(a.vorher.objekte.get(oid)!.name);
  }
  a.schritte.push(...offen.schritte);
  meldeStatus();
}

let angemeldet = false;
// Einmal (app/fernsteuerung.ts, nach methodenRezeptAnmelden): die Methoden aufnehmen/beenden und die Haken um jeden Aufruf
export function aufnahmeAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("rezept.aufnehmen", (p, kx) => rezeptAufnehmenFern(p, kx));
  methodeAnmelden("rezept.beenden", (p, kx) => rezeptBeendenFern(p, kx));
  aufrufHakenSetzen({ vor: vorAufruf, nach: nachAufruf });
  // Trennt sich der aufnehmende Client (Absturz, Neustart des MCP-Servers → neue Verbindung), könnte niemand die Aufnahme
  // mehr beenden: sie endet wie verwerfen (die Objekte bleiben stehen), ein neuer Client kann wieder aufnehmen.
  effect(() => {
    const ids = new Set(fernClients.value.map((c) => c.id));
    const a = aufnahme;
    if (!a) return;
    if (ids.has(a.clientId)) a.verbunden = true;
    else if (a.verbunden) {
      aufnahmeLoesen();
      meldung.value = { text: `Aufnahme „${a.name}“ beendet – ${a.client} ist nicht mehr verbunden (nichts gespeichert)`, art: "info" };
    }
  });
}

// Für Tests: Aufnahme zurücksetzen
export const aufnahmeVergessen = (): void => aufnahmeLoesen();
export const aufnahmeLaeuft = (): boolean => aufnahme !== null;
