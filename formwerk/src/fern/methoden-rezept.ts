// Rezepte: ein gespeicherter, parametrierter Stapel. Anlegen, Ändern und Neu-Abspielen laufen über den
// Stapel mit Rollback (methoden-stapel.ts, Optionen aliasNamen/nach/herkunft) – kein zweiter Motor. DOM-frei (Test:
// scripts/rezept-test.ts).
//
// Anlegen:   Schritte mit den Startwerten abspielen; die Ergebnisobjekte (ergebnis: ["$halter"]) bekommen einen Erzeuger
//            art „rezept“ (parameter: rezept, ergebnis, lage + die Werte; bezugsFlaechen = ihre Rollen), alles
//            Zwischenliegende wird gelöscht – EIN Verlaufsschritt „Rezept ‚Halter‘“.
// Abspielen: neue Werte → Schritte erneut abspielen, die neuen Ergebnisse auf die BESTEHENDEN Objekte abbilden (Id, Name,
//            Farbe, Gruppe, Sichtbarkeit bleiben; Platzierung = aktuelle Lage × lage⁻¹ × Platzierung des Ergebnisses),
//            Zwischenobjekte löschen – EIN Schritt „Rezept ‚Halter‘: innenbreite 78 → 85“. Scheitert etwas: zurück zur
//            Marke, die alte Geometrie bleibt (stapel_fehler). Das Rezept ist abgeschlossen (rezepte/auswerten.ts): es
//            kann nie andere Teile der Szene ändern – tut ein Auto-Boolean es doch, wird zurückgesetzt.

import { markeLoesen, markeSetzen, markeZusammenfassen, mitHerkunft, schritteSeitMarke, stand as standSignal, uebernehmen, zustand } from "../app/zustand.ts";
import { meldung, starten } from "../befehle/rahmen.ts";
import type { RegalAntwort } from "../plattform.ts";
import { Rezept, REZEPT_GRENZEN, REZEPT_VERSION, RezeptParameter } from "../daten/rezept.ts";
import type { Erzeuger } from "../daten/schema.ts";
import { rezeptSetzen } from "../erzeuger/ablauf.ts";
import { befehl } from "../befehle/register.ts";
import { bearbeitbar } from "../erzeuger/registry.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import { rollenLesen } from "../szene/rollen.ts";
import { type Auswahl, auswahlBereinigen, mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt, unterschied } from "../szene/szene.ts";
import { invers, matMal } from "../werkzeuge/mathe.ts";
import { lesbarPruefen, RezeptFehler, rezeptPruefen, schritteAuswerten, werteBilden } from "../rezepte/auswerten.ts";
import type { BefehlKurz } from "./ergebnisse.ts";
import { ablaufAbmelden, ablaufAnmelden, ablaufBeenden, ablaufBeginnen, fernHerkunft, zurueckZurMarke } from "./marken.ts";
import { type BefehlLauf, befehlAusgabe, laufEnde, offenerLaufVon, rezeptAntwortenHaken, rezeptBefehlHaken } from "./methoden-befehl.ts";
import { type Aliase, stapelAusfuehren } from "./methoden-stapel.ts";
import { auswahlBild, befehlFrei, kernNoetig, objektBild, objektRef, standPruefen } from "./methoden-szene.ts";
import { ALIAS_BEZUG, type BefehlErgebnis, type Params, type RezeptBild } from "./protokoll.ts";
import { befehlSchritt, hatPunkte, hatRichtungen, objektRefs, type Umschreiber } from "./rezept-schritt.ts";
import { aenderungsText, ergebnisVon, type Instanz, instanzen, instanzVon, istRezeptTeil, type Koerper, lageLesen, lageText, rezeptIdVon, rezepteVon, rezeptSuchen, werteVon } from "../rezepte/zugriff.ts";
import { clientAnzeige, FernFehler, type FernKontext, fehlerBild, methodeAnmelden } from "./verteiler.ts";

const zustandStand = () => standSignal.peek();

// ── Fehler ───────────────────────────────────────────────────────────────────────────────────────────────

export function alsFernFehler(e: unknown): unknown {
  return e instanceof RezeptFehler ? new FernFehler(e.kuerzel, e.message, e.daten) : e;
}
async function mitFernFehler<T>(f: () => Promise<T> | T): Promise<T> {
  try {
    return await f();
  } catch (e) {
    throw alsFernFehler(e);
  }
}

function eindeutigerName(s: Szene, name: string, ohne: ReadonlySet<string> = new Set()): string {
  const vorhanden = new Set([...s.objekte.values()].filter((o) => !ohne.has(o.id)).map((o) => o.name));
  if (!vorhanden.has(name)) return name;
  for (let n = 2; ; n++) if (!vorhanden.has(`${name} ${n}`)) return `${name} ${n}`;
}

// ── Parameter-Definitionen aus den Params ────────────────────────────────────────────────────────────────

export function parameterDefinitionen(roh: Params<"rezept.anlegen">["parameter"] | undefined): RezeptParameter[] {
  if (roh === undefined) return [];
  const liste: unknown[] = Array.isArray(roh)
    ? roh
    : Object.entries(roh).map(([name, v]) => (typeof v === "object" && v !== null ? { name, ...v } : { name, wert: typeof v === "string" ? Number(v.replace(",", ".")) : v }));
  const aus: RezeptParameter[] = [];
  const probleme: { pfad: string; text: string }[] = [];
  liste.forEach((x, i) => {
    const r = RezeptParameter.safeParse(x);
    if (r.success) aus.push(r.data);
    else for (const f of r.error.issues.slice(0, 2)) probleme.push({ pfad: `parameter.${(x as { name?: string })?.name ?? i}${f.path.length ? `.${f.path.join(".")}` : ""}`, text: f.message });
  });
  if (probleme.length) throw new FernFehler("params", `Parameter des Rezepts passen nicht – ${probleme.slice(0, 4).map((p) => `${p.pfad}: ${p.text}`).join("; ")}`, { probleme });
  return aus;
}

// Nur Zahlen für bestehende Parameter (Kopie, setzen): {name: Zahl | "Zahl" | "${ausdruck}"}
const werteGegeben = (roh: Readonly<Record<string, unknown>> | readonly unknown[] | undefined): Record<string, unknown> => {
  if (!roh) return {};
  if (Array.isArray(roh)) return Object.fromEntries(roh.filter((x): x is { name: string; wert: number } => typeof x?.name === "string").map((x) => [x.name, x.wert]));
  return roh as Record<string, unknown>;
};

// ── Abspielen ────────────────────────────────────────────────────────────────────────────────────────────

export interface Auftrag {
  rezept: Rezept; // die Fassung, mit der abgespielt wird
  werte: Record<string, number>;
  ziele?: (string | undefined)[]; // vorhandene Objekte je Ergebnis-Alias (Neu-Abspielen); fehlt: neu anlegen
  name: string; // Name des Verlaufsschritts
  liste?: readonly Rezept[]; // ersetzt die Rezepte des Projekts im selben Schritt (anlegen, aendern)
  pruefen?: boolean;
  herkunft?: { quelle: "nutzer" } | { quelle: "fern"; client: string };
  vomNutzer?: boolean; // eigenes Abspielen des Nutzers (Panel, Direktbearbeitung): Zurücksetzen auch über seine Schritte
  warnungen?: string[];
  ausblenden?: ReadonlySet<string>; // nur mit pruefen: während der Probe ausgeblendet (StapelOptionen.ausblenden)
}
export interface Abgespielt {
  ergebnis: BefehlKurz & { schritte?: number };
  ids: string[]; // die Objekte des Rezepts danach, in Ergebnis-Reihenfolge
  rezept: Rezept;
  warnungen: string[];
}

// Was nach den Schritten zu tun ist (Stapel-Option nach, Aufnahme beenden): die Ergebnisobjekte zu Rezept-Teilen machen
// bzw. auf die bestehenden Objekte abbilden, Zwischenobjekte löschen, die Liste der Rezepte nachführen.
export interface AbbildenEin {
  vorher: Szene; // Zustand vor den Schritten
  auswahlVorher?: Auswahl; // Neu-Abspielen: die Auswahl vor den Schritten bleibt (die Schritte wählen Zwischenobjekte)
  jetzt: { szene: Szene; auswahl: Auswahl };
  ergebnis: readonly Koerper[]; // die Objekte der Ergebnis-Aliase, in Reihenfolge von rezept.ergebnis
  rezept: Rezept;
  werte: Readonly<Record<string, number>>;
  ziel?: readonly (string | undefined)[]; // vorhandene Objekte je Ergebnis (Neu-Abspielen); fehlt: neu anlegen
  liste?: readonly Rezept[];
  nurDiese?: ReadonlySet<string>; // Aufnahme: nur diese neuen Objekte sind Zwischenobjekte (die eigenen des Nutzers bleiben)
  fremdGeprueft?: boolean; // die Aufnahme hat schon bei jedem Aufruf geprüft, was er anfasste (der Nutzer darf nebenbei arbeiten)
}
export interface Abgebildet {
  zustand: { szene: Szene; auswahl: Auswahl };
  ids: string[];
  rezept: Rezept;
  warnungen: string[];
}

// Haben die Schritte etwas verändert, das nicht zum Rezept gehört (Auto-Boolean, Fehlgriff)? Dann Fehler.
export function fremdesPruefen(vorher: Szene, jetzt: Szene, rezeptName: string): ReturnType<typeof unterschied> {
  const d = unterschied(vorher, jetzt);
  const fremd = [...d.geaendert, ...d.entfernt].map((id) => vorher.objekte.get(id)?.name ?? id);
  if (fremd.length) throw new FernFehler("befehl_fehler", `Rezept „${rezeptName}“ hat ${fremd.slice(0, 3).map((n) => `„${n}“`).join(", ")} verändert, das nicht dazugehört – ein Rezept bleibt in sich (Boolean „neu“ statt „auto“ nehmen)`, { text: "Rezept griff auf fremde Objekte zu", fremd });
  return d;
}

export async function abbilden(e: AbbildenEin): Promise<Abgebildet> {
  const { rezept, werte, ergebnis, ziel } = e;
  const d = e.fremdGeprueft ? unterschied(e.vorher, e.jetzt.szene) : fremdesPruefen(e.vorher, e.jetzt.szene, rezept.name);
  if (new Set(ergebnis.map((o) => o.id)).size !== ergebnis.length) throw new FernFehler("befehl_fehler", `Zwei Ergebnisse (${rezept.ergebnis.join(", ")}) sind dasselbe Objekt – je Alias ein eigenes Teil`, { text: "Ergebnisse doppelt" });
  const neuIds = new Set(d.neu);
  ergebnis.forEach((o, i) => {
    if (!neuIds.has(o.id)) throw new FernFehler("befehl_fehler", `Ergebnis ${rezept.ergebnis[i]} ist ein Objekt, das schon vorher da war`, { text: "Ergebnis nicht neu" });
  });
  let szene = e.jetzt.szene;
  let auswahl = ziel && e.auswahlVorher ? e.auswahlVorher : e.jetzt.auswahl;
  const warnungen: string[] = [];
  const weg = new Set(e.nurDiese ? d.neu.filter((id) => e.nurDiese!.has(id)) : d.neu);
  const lagenNeu = ergebnis.map((o) => [...o.platzierung] as Matrix4);
  const satzId = ergebnis.length > 1 ? ((ziel ?? []).map((z) => (z ? (e.vorher.objekte.get(z) as Koerper | undefined)?.erzeuger?.satz?.id : undefined)).find((x) => x) ?? neueId("s")) : undefined;
  const parameter = (alias: string, lage: readonly number[]): Erzeuger["parameter"] => ({ rezept: rezept.id, ergebnis: alias, ...werte, lage: lageText(lage) });
  const bezug = (o: Koerper) => rollenLesen(o).flatMap((r) => (r.name.length <= 64 ? r.tags.map((tag) => ({ tag, rolle: r.name })) : []));
  const ersatz = new Map<string, SzObjekt>(); // Rezept-Teile und nachgeführte Maße
  let rezeptNeu = rezept;
  let ids: string[];
  if (!ziel) {
    // Anlegen: die Ergebnisobjekte werden die Rezept-Teile
    let gruppe: string | undefined;
    if (ergebnis.length > 1) {
      gruppe = neueId("g");
      const namen = new Set(szene.gruppen.map((g) => g.name));
      let gn = rezept.name;
      for (let n = 2; namen.has(gn); n++) gn = `${rezept.name} ${n}`;
      szene = { ...szene, gruppen: [...szene.gruppen, { id: gruppe, name: gn, offen: true }] };
    }
    const belegt = new Set<string>();
    ergebnis.forEach((o, i) => {
      weg.delete(o.id);
      const alias = rezept.ergebnis[i]!;
      const basis = ergebnis.length === 1 ? rezept.name : `${rezept.name} · ${alias.slice(1)}`;
      let name = eindeutigerName(szene, basis, weg);
      for (let n = 2; belegt.has(name); n++) name = `${basis} ${n}`;
      belegt.add(name);
      const erzeuger: Erzeuger = {
        art: "rezept",
        version: REZEPT_VERSION,
        parameter: parameter(alias, o.platzierung),
        ...(satzId && { satz: { id: satzId, rolle: alias.slice(1), partner: ergebnis.filter((x) => x !== o).map((x) => x.id) } }),
        bezugsFlaechen: bezug(o),
      };
      const neu: Koerper = { ...o, name, erzeuger, ...(gruppe && !o.gruppe && { gruppe }) };
      neu.rollen = rollenLesen(neu);
      ersatz.set(o.id, neu);
    });
    // Rezept.lage hält die Lagen des ERSTEN Anlegens: ein weiteres Teil (anlegen {aus}) lässt das Rezept, wie es ist
    const schonDa = (e.liste ?? rezepteVon(e.vorher)).some((r) => r.id === rezept.id);
    if (!schonDa || !rezept.lage) rezeptNeu = { ...rezept, lage: lagenNeu };
    ids = ergebnis.map((o) => o.id);
  } else {
    // Neu-Abspielen: die neuen Ergebnisse ersetzen die Geometrie der bestehenden Objekte
    const masseWeg = new Set<string>();
    let farbenWeg = 0;
    let kantenWeg = 0;
    let teilauswahl = auswahl.teile;
    for (const [i, o] of ergebnis.entries()) {
      const zid = ziel[i];
      if (zid === undefined) {
        warnungen.push(`Ergebnis ${rezept.ergebnis[i]} fehlt in der Szene – nicht neu angelegt`);
        continue;
      }
      const alt = e.vorher.objekte.get(zid) as Koerper | undefined;
      if (!alt) continue;
      const b = bearbeitbar(alt, "rezept");
      if (!b.ok) throw new FernFehler("verboten", b.grund);
      const lageAlt = lageLesen(alt.erzeuger?.parameter.lage) ?? (alt.platzierung as Matrix4);
      const platzierung = matMal(matMal(alt.platzierung as Matrix4, invers(lageAlt)), o.platzierung as Matrix4) as Matrix4;
      const erzeuger: Erzeuger = { ...(alt.erzeuger as Erzeuger), art: "rezept", version: REZEPT_VERSION, parameter: parameter(rezept.ergebnis[i]!, o.platzierung), bezugsFlaechen: bezug(o) };
      const neu: Koerper = { ...alt, handle: o.handle, platzierung, erzeuger };
      delete neu.basisHandle;
      neu.rollen = rollenLesen(neu);
      // Die Tags des neuen Körpers sind alle neu: Flächen über ihre Rolle abbilden (eine Rolle mit genau dieser Fläche, im
      // neuen Körper wieder genau eine); Kanten haben keine Rollen – sie fallen weg (Warnung)
      const karte = new Map<number, number>();
      for (const r of rollenLesen(alt)) {
        const n = r.tags.length === 1 ? neu.rollen.find((x) => x.name === r.name) : undefined;
        if (n && n.tags.length === 1) karte.set(r.tags[0]!, n.tags[0]!);
      }
      neu.flaechenFarben = alt.flaechenFarben.flatMap(([tag, farbe]) => (karte.has(tag) ? [[karte.get(tag)!, farbe] as typeof alt.flaechenFarben[number]] : []));
      farbenWeg += alt.flaechenFarben.length - neu.flaechenFarben.length;
      for (const roh of szene.objekte.values()) {
        // ein Maß kann an zwei Ergebnissen hängen: auf dem schon nachgeführten aufbauen
        const m = (ersatz.get(roh.id) ?? roh) as typeof roh;
        if (m.art !== "mass" || masseWeg.has(m.id) || !m.ziele.some((x) => x.objekt === alt.id && x.tag !== undefined)) continue;
        if (m.ziele.some((x) => x.objekt === alt.id && x.tag !== undefined && !karte.has(x.tag))) masseWeg.add(m.id);
        else ersatz.set(m.id, { ...m, ziele: m.ziele.map((x) => (x.objekt === alt.id && x.tag !== undefined ? { ...x, tag: karte.get(x.tag)! } : x)) });
      }
      kantenWeg += teilauswahl.filter((x) => x.objekt === alt.id && x.art === "kante").length;
      teilauswahl = teilauswahl.flatMap((x) => (x.objekt !== alt.id ? [x] : x.art === "flaeche" && karte.has(x.tag) ? [{ ...x, tag: karte.get(x.tag)! }] : []));
      ersatz.set(alt.id, neu);
    }
    if (farbenWeg) warnungen.push(`${farbenWeg === 1 ? "Eine Flächenfarbe" : `${farbenWeg} Flächenfarben`} auf alten Flächen entfernt`);
    for (const m of masseWeg) weg.add(m);
    if (masseWeg.size) warnungen.push(`${masseWeg.size === 1 ? "Ein Maß" : `${masseWeg.size} Maße`} auf alten Flächen entfernt`);
    if (kantenWeg) warnungen.push(`${kantenWeg === 1 ? "Eine gewählte Kante" : `${kantenWeg} gewählte Kanten`} aus der Auswahl genommen – Kanten haben nach dem Neu-Abspielen neue Tags`);
    auswahl = { ...auswahl, teile: teilauswahl };
    ids = ziel.filter((z): z is string => z !== undefined);
  }
  for (const o of ersatz.values()) szene = mitObjekt(szene, o);
  szene = ohneObjekte(szene, weg);
  if (e.liste || rezeptNeu !== rezept) {
    const basis = e.liste ?? rezepteVon(szene);
    szene = { ...szene, rezepte: basis.some((r) => r.id === rezeptNeu.id) ? basis.map((r) => (r.id === rezeptNeu.id ? rezeptNeu : r)) : [...basis, rezeptNeu] };
  }
  auswahl = ziel ? auswahlBereinigen(szene, auswahl) : { objekte: ids, teile: [] };
  return { zustand: { szene, auswahl }, ids, rezept: rezeptNeu, warnungen };
}

// Das Rezept (ggf. mit seiner neuen Fassung) auf neue oder vorhandene Objekte abbilden. Ein Verlaufsschritt.
export async function abspielen(a: Auftrag, kx: FernKontext): Promise<Abgespielt> {
  lesbarPruefen(a.rezept);
  // Ein Rezept aus einer fremden Datei ist Daten: vor jedem Abspielen noch einmal die Regeln (Allowlist, abgeschlossen, Namen)
  try {
    rezeptPruefen(a.rezept);
  } catch (e) {
    throw alsFernFehler(e);
  }
  const schritte = schritteAuswerten(a.rezept, a.werte);
  const herkunft = a.herkunft ?? fernHerkunft(kx);
  let abgebildet: Abgebildet | undefined;
  const nach = async ({ al, vorher }: { al: Aliase; vorher: { szene: Szene; auswahl: Auswahl } }) => {
    const jetzt = zustand.peek();
    const ergebnis = a.rezept.ergebnis.map((alias) => {
      const id = al.aufloesen(alias);
      const o = jetzt.szene.objekte.get(id);
      if (!o) throw new FernFehler("befehl_fehler", `Ergebnis ${alias} gibt es nach dem Abspielen nicht mehr`, { text: `Ergebnis ${alias} fehlt` });
      if (o.art !== "koerper") throw new FernFehler("befehl_fehler", `Ergebnis ${alias} ist kein Körper (${o.art}) – Rezepte liefern Körper`, { text: `Ergebnis ${alias} ist kein Körper` });
      return o;
    });
    abgebildet = await abbilden({ vorher: vorher.szene, auswahlVorher: vorher.auswahl, jetzt, ergebnis, rezept: a.rezept, werte: a.werte, ziel: a.ziele, liste: a.liste });
    mitHerkunft(herkunft, () => uebernehmen(a.name, abgebildet!.zustand));
  };
  const ergebnis = (await stapelAusfuehren(
    { schritte, name: a.name, ...(a.pruefen && { pruefen: true }), ausgabe: "kurz", beiFehler: "zuruecksetzen" },
    kx,
    { aliasNamen: true, rezept: true, nach, herkunft, ...(a.vomNutzer && { auchNutzerZurueck: true }), ...(a.ausblenden && { ausblenden: a.ausblenden }) },
  )) as Abgespielt["ergebnis"];
  return { ergebnis, ids: abgebildet!.ids, rezept: abgebildet!.rezept, warnungen: [...(a.warnungen ?? []), ...abgebildet!.warnungen] };
}

// ── Anlegen ──────────────────────────────────────────────────────────────────────────────────────────────

function rezeptBauen(p: { name: string; parameter?: Params<"rezept.anlegen">["parameter"]; schritte: Record<string, unknown>[]; ergebnis?: string[] }, kx: FernKontext, warnungen: string[]): Rezept {
  const parameter = parameterDefinitionen(p.parameter);
  let ergebnis = p.ergebnis;
  if (!ergebnis?.length) {
    // der letzte Alias, den ein Schritt vergibt
    const letzter = [...p.schritte].reverse().map((s) => (typeof s.als === "string" ? s.als : (s.erzeuger as { als?: unknown } | undefined)?.als)).find((x): x is string => typeof x === "string");
    if (!letzter) throw new FernFehler("params", "ergebnis fehlt – die Aliase der Ergebnisobjekte, z. B. [\"$halter\"]", { probleme: [{ pfad: "ergebnis", text: "angeben" }] });
    ergebnis = [letzter];
    warnungen.push(`ergebnis fehlte – ${letzter} (der letzte Alias) genommen`);
  }
  const r = Rezept.safeParse({
    id: neueId("r"),
    name: p.name,
    version: REZEPT_VERSION,
    parameter,
    schritte: p.schritte,
    ergebnis,
    quelle: { client: clientAnzeige(kx.client.name), datum: new Date().toISOString() },
  });
  if (!r.success) {
    const probleme = r.error.issues.slice(0, 5).map((x) => ({ pfad: x.path.join("."), text: x.message }));
    throw new FernFehler("params", `Rezept „${p.name}“ passt nicht – ${probleme.map((x) => `${x.pfad}: ${x.text}`).join("; ")}`, { probleme });
  }
  return r.data;
}

function namenEindeutig(s: Szene, name: string, ausser?: string): void {
  if (rezepteVon(s).some((r) => r.name === name && r.id !== ausser)) throw new FernFehler("params", `Rezept „${name}“ gibt es schon – rezept.aendern oder einen anderen Namen`, { probleme: [{ pfad: "name", text: "gibt es schon" }] });
}

// Antwort: Kurzform des Stapels, dazu das Rezept
function antwort(aktion: string, a: Abgespielt, extra: Record<string, unknown> = {}): RezeptBild {
  const e = a.ergebnis;
  const warnungen = [...(e.warnungen ?? []), ...a.warnungen];
  return {
    ok: true,
    aktion,
    rezept: { id: a.rezept.id, name: a.rezept.name },
    ...extra,
    objekte: [...e.neu, ...e.geaendert],
    ...(e.entfernt.length > 0 && { entfernt: e.entfernt }),
    ...(e.schritte !== undefined && { schritte: e.schritte }),
    ...(e.pruefungen !== undefined && { pruefungen: e.pruefungen }),
    ...(e.probelauf === true && { probelauf: true }),
    ...(e.zusammengefasst === false && { zusammengefasst: false }),
    ...(warnungen.length && { warnungen }),
    stand: e.stand,
  };
}

export async function rezeptAnlegenFern(p: Params<"rezept.anlegen">, kx: FernKontext, regal?: RegalLeser, vomNutzer = false): Promise<RezeptBild> {
  standPruefen(p.erwarteterStand);
  befehlFrei("rezept.anlegen");
  await kernNoetig(kx);
  return mitFernFehler(async () => {
    const szene = zustand.peek().szene;
    const warnungen: string[] = [];
    let rezept: Rezept;
    let liste: readonly Rezept[] | undefined;
    let werte: Record<string, number>;
    if (p.aus !== undefined) {
      if (p.aus.startsWith("regal:")) {
        if (!regal) throw new FernFehler("nicht_gebaut", "Das Rezept-Regal gibt es in dieser Instanz nicht", { id: "rezept.regal" });
        const r = await regal.lesen(p.aus.slice(6));
        const inhalt = (x: Rezept) => JSON.stringify([x.name, x.parameter, x.schritte, x.ergebnis]);
        const da = rezepteVon(szene).find((x) => inhalt(x) === inhalt(r)); // dasselbe Rezept liegt schon im Projekt
        if (da) rezept = da;
        else {
          // Eine Kopie: neue Id, eindeutiger Name – das Projekt bleibt ohne Regal vollständig
          let name = r.name;
          for (let n = 2; rezepteVon(szene).some((x) => x.name === name); n++) name = `${r.name.slice(0, 76)} ${n}`;
          if (name !== r.name) warnungen.push(`Rezept „${r.name}“ gibt es im Projekt schon – die Kopie heißt „${name}“`);
          if (rezepteVon(szene).length >= REZEPT_GRENZEN.rezepte) throw new FernFehler("zu_gross", `Höchstens ${REZEPT_GRENZEN.rezepte} Rezepte je Projekt`, { grenze: REZEPT_GRENZEN.rezepte });
          rezept = { ...r, id: neueId("r"), name, quelle: { client: clientAnzeige(kx.client.name), datum: new Date().toISOString() } };
          delete rezept.lage;
          liste = [...rezepteVon(szene), rezept];
        }
      } else rezept = rezeptSuchen(szene, p.aus);
      werte = werteBilden(rezept, werteGegeben(p.parameter as Record<string, unknown> | undefined));
      rezeptPruefenAlles(rezept);
    } else {
      namenEindeutig(szene, p.name!);
      rezept = rezeptBauen({ name: p.name!, parameter: p.parameter, schritte: p.schritte!, ergebnis: p.ergebnis }, kx, warnungen);
      rezeptPruefenAlles(rezept);
      werte = werteBilden(rezept, {});
      if (rezepteVon(szene).length >= REZEPT_GRENZEN.rezepte) throw new FernFehler("zu_gross", `Höchstens ${REZEPT_GRENZEN.rezepte} Rezepte je Projekt`, { grenze: REZEPT_GRENZEN.rezepte });
      liste = [...rezepteVon(szene), rezept];
    }
    const neuesRezept = p.aus === undefined || liste !== undefined;
    const r = await abspielen({ rezept, werte, name: `Rezept ‚${rezept.name}‘`, ...(liste && { liste }), ...(p.pruefen && { pruefen: true }), warnungen, ...(vomNutzer && { vomNutzer: true, herkunft: { quelle: "nutzer" as const } }) }, kx);
    return antwort("anlegen", r, { werte: kurzWerte(werte), neuesRezept });
  });
}

function rezeptPruefenAlles(r: Rezept): void {
  rezeptPruefen(r);
}
const kurzWerte = (w: Readonly<Record<string, number>>) => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Number(v.toFixed(6))]));

// ── Setzen ───────────────────────────────────────────────────────────────────────────────────────────────

// Das Rezept-Teil bzw. die Instanz, die gemeint ist
function teilFinden(s: Szene, ref: string, objekt?: string): { rezept: Rezept; instanz: Instanz; teil: Koerper } {
  if (objekt === undefined) {
    // erst als Objekt, dann als Rezept
    let o: SzObjekt | undefined;
    try {
      o = objektRef(ref);
    } catch (e) {
      if (!(e instanceof FernFehler && e.kuerzel === "nicht_gefunden")) throw e;
    }
    if (o) {
      if (!istRezeptTeil(o)) throw new FernFehler("verboten", `„${o.name}“ ist kein Rezept-Teil${"erzeuger" in o && o.erzeuger ? ` (Erzeuger ${o.erzeuger.art}) – formwerk_erzeuger nehmen` : ""}`);
      return { ...instanzVon(s, o), teil: o };
    }
    const rezept = rezeptSuchen(s, ref);
    const inst = instanzen(s, rezept);
    if (inst.length !== 1) throw new FernFehler(inst.length ? "mehrdeutig" : "nicht_gefunden", inst.length ? `Rezept „${rezept.name}“ hat ${inst.length} Teile – objekt nennen (${inst.slice(0, 5).map((i) => i.objekte[0]!.name).join(", ")})` : `Rezept „${rezept.name}“ hat kein Teil in der Szene – rezept.anlegen {aus: "${rezept.name}"}`, { was: "rezept", id: rezept.id });
    return { rezept, instanz: inst[0]!, teil: inst[0]!.objekte[0]! };
  }
  const o = objektRef(objekt);
  if (!istRezeptTeil(o)) throw new FernFehler("verboten", `„${o.name}“ ist kein Rezept-Teil`);
  return { ...instanzVon(s, o), teil: o };
}

export interface SetzenAuftrag {
  teil: Koerper;
  rezept: Rezept;
  instanz: Instanz;
  neu: Record<string, number>; // vollständige neue Werte
  pruefen?: boolean;
  herkunft?: Auftrag["herkunft"];
  vomNutzer?: boolean;
}
export async function setzenAbspielen(a: SetzenAuftrag, kx: FernKontext): Promise<RezeptBild> {
  const alt = werteVon(a.teil, a.rezept);
  const text = aenderungsText(alt, a.neu);
  if (!text) return { ok: true, aktion: "setzen", rezept: { id: a.rezept.id, name: a.rezept.name }, unveraendert: true, objekte: [], stand: zustandStand() };
  const r = await abspielen({ rezept: a.rezept, werte: a.neu, ziele: a.instanz.ziele, name: `Rezept ‚${a.rezept.name}‘: ${text}`, ...(a.pruefen && { pruefen: true }), ...(a.herkunft && { herkunft: a.herkunft }), ...(a.vomNutzer && { vomNutzer: true }) }, kx);
  return antwort("setzen", r, { werte: kurzWerte(a.neu), geaendert: text });
}

export async function rezeptSetzenFern(p: Params<"rezept.setzen">, kx: FernKontext): Promise<RezeptBild> {
  standPruefen(p.erwarteterStand);
  befehlFrei("rezept.setzen");
  await kernNoetig(kx);
  return mitFernFehler(async () => {
    const ref = p.objekt ?? p.id;
    if (ref === undefined) throw new FernFehler("params", "id (Rezept-Teil oder Rezept) oder objekt angeben", { probleme: [{ pfad: "id", text: "angeben" }] });
    const { rezept, instanz, teil } = teilFinden(zustand.peek().szene, ref, p.objekt !== undefined ? p.objekt : undefined);
    lesbarPruefen(rezept);
    const b = bearbeitbar(teil, "rezept");
    if (!b.ok) throw new FernFehler("verboten", b.grund);
    const neu = werteBilden(rezept, p.parameter, werteVon(teil, rezept));
    return setzenAbspielen({ teil, rezept, instanz, neu, pruefen: p.pruefen }, kx);
  });
}

// ── Ändern, Löschen, Lesen ───────────────────────────────────────────────────────────────────────────────

// Eine neue Fassung des Rezepts auf alle seine Teile abspielen (jedes behält seine Werte, soweit der Parameter noch da
// ist): EIN Verlaufsschritt; scheitert ein Teil, bleibt alles beim Alten – auch das alte Rezept.
export async function fassungErsetzen(alt: Rezept, neu: Rezept, kx: FernKontext, o: { name: string; pruefen?: boolean; vomNutzer?: boolean; herkunft?: Auftrag["herkunft"]; warnungen?: string[] }): Promise<Abgespielt> {
  const szene = zustand.peek().szene;
  const inst = instanzen(szene, alt);
  const liste = rezepteVon(szene).map((r) => (r.id === alt.id ? neu : r));
  const warnungen = o.warnungen ?? [];
  if (!inst.length) {
    const probe = werteBilden(neu, {});
    return probeOderListe(neu, liste, probe, o.name, o.pruefen, kx);
  }
  const m = markeVorAendern(kx, o.herkunft, !!o.vomNutzer);
  try {
    let letzte: Abgespielt | null = null;
    const werteJe = inst.map((i) => {
      const bisher = werteVon(i.objekte[0]!, alt);
      const w: Record<string, unknown> = {};
      for (const q of neu.parameter) if (bisher[q.name] !== undefined && alt.parameter.some((x) => x.name === q.name)) w[q.name] = bisher[q.name];
      return werteBilden(neu, w);
    });
    for (const [k, i] of inst.entries()) {
      const bearb = bearbeitbar(i.objekte[0], "rezept");
      if (!bearb.ok) throw new FernFehler("verboten", bearb.grund);
      letzte = await abspielen({ rezept: neu, werte: werteJe[k]!, ziele: i.ziele, name: o.name, liste, warnungen, ...(o.pruefen && { pruefen: true }), ...(o.herkunft && { herkunft: o.herkunft }), ...(o.vomNutzer && { vomNutzer: true }) }, kx);
    }
    m.fertig(!!o.pruefen);
    return letzte!;
  } catch (e) {
    const z = m.fehler();
    if (!z.ok && e instanceof FernFehler) throw new FernFehler(e.kuerzel, `${e.message} – ACHTUNG: frühere Teile nicht zurückgesetzt (${z.grund})`, { ...e.daten, zurueckgesetzt: false, grund: z.grund });
    throw e;
  }
}

export async function rezeptAendernFern(p: Params<"rezept.aendern">, kx: FernKontext): Promise<RezeptBild> {
  standPruefen(p.erwarteterStand);
  befehlFrei("rezept.aendern");
  await kernNoetig(kx);
  return mitFernFehler(async () => {
    const szene = zustand.peek().szene;
    const alt = rezeptSuchen(szene, p.id);
    lesbarPruefen(alt);
    if (p.name !== undefined) namenEindeutig(szene, p.name, alt.id);
    const neu = Rezept.parse({
      ...alt,
      ...(p.name !== undefined && { name: p.name }),
      ...(p.schritte && { schritte: p.schritte }),
      ...(p.ergebnis && { ergebnis: p.ergebnis }),
      ...(p.parameter && { parameter: parameterDefinitionen(p.parameter) }),
      lage: undefined,
    });
    delete neu.lage;
    rezeptPruefenAlles(neu);
    const inst = instanzen(szene, alt);
    // Die Ergebnisse müssen zu den vorhandenen Teilen passen: andere Aliase → die Teile wären verwaist
    if (p.ergebnis && inst.length) throw new FernFehler("verboten", "ergebnis lässt sich nicht ändern, solange das Rezept Teile in der Szene hat – erst rezept.loeschen oder ein neues Rezept anlegen", {});
    const r = await fassungErsetzen(alt, neu, kx, { name: `Rezept ‚${neu.name}‘ geändert`, ...(p.pruefen && { pruefen: true }) });
    return antwort("aendern", r, { teile: inst.length, ...(inst.length === 0 && { werte: kurzWerte(werteBilden(neu, {})) }) });
  });
}

// Mehrere Teile nacheinander abspielen = mehrere Schritte; die Marke fasst sie zu einem zusammen und setzt bei einem
// Fehler alles zurück (die Stapel davor sind schon fertig). Ein Ablauf (marken.ts): zwischen zwei Teilen ist das erste schon
// neu, das zweite noch alt – diesen Stand sichert der Autosave nicht.
// vomNutzer: der Nutzer spielt selbst ab (Panel, „Ja“) – seine Schritte seit der Marke sind dieser Lauf, nicht Arbeit dazwischen
function markeVorAendern(kx: FernKontext, herkunft: Auftrag["herkunft"] = { quelle: "fern", client: "Rezept" }, vomNutzer = false) {
  const marke = ablaufBeginnen("Rezept ändern", { kx, auchNutzer: vomNutzer });
  return {
    fertig(probelauf: boolean) {
      const seit = schritteSeitMarke(marke);
      if (!probelauf && seit && seit.length > 1 && (vomNutzer || !seit.some((e) => e.quelle === "nutzer"))) mitHerkunft(herkunft ?? { quelle: "fern", client: "Rezept" }, () => markeZusammenfassen(marke, seit[seit.length - 1]!.name));
      ablaufBeenden(marke);
    },
    // Ein späteres Exemplar scheiterte: auch die schon abgespielten (und die neue Fassung im ersten) zurücknehmen
    fehler(): { ok: true } | { ok: false; grund: string } {
      const r = schritteSeitMarke(marke)?.length ? zurueckZurMarke(marke, { client: { id: 0, name: "Rezept", cwd: null } } as FernKontext, vomNutzer) : ({ ok: true } as const);
      ablaufBeenden(marke);
      return r;
    },
  };
}

async function probeOderListe(neu: Rezept, liste: readonly Rezept[], werte: Record<string, number>, name: string, pruefen: boolean | undefined, kx: FernKontext): Promise<Abgespielt> {
  // Ohne Teile in der Szene: zur Probe abspielen (Schritte laufen, ob sie noch gehen), dann zurücksetzen und nur die Liste ändern
  const probe = await abspielen({ rezept: neu, werte, name: `${name} (Probe)`, pruefen: true }, kx);
  if (pruefen) return probe;
  const z = zustand.peek();
  mitHerkunft(fernHerkunft(kx), () => uebernehmen(name, { ...z, szene: { ...z.szene, rezepte: liste } }));
  return { ...probe, ergebnis: { ...probe.ergebnis, probelauf: undefined, neu: [], geaendert: [], stand: zustandStand() } as Abgespielt["ergebnis"], warnungen: probe.warnungen.filter((w) => !w.startsWith("Probelauf")) };
}

export async function rezeptLoeschenFern(p: Params<"rezept.loeschen">, kx: FernKontext): Promise<RezeptBild> {
  standPruefen(p.erwarteterStand);
  befehlFrei("rezept.loeschen");
  return mitFernFehler(() => {
    const z = zustand.peek();
    const rezept = rezeptSuchen(z.szene, p.id);
    let szene = z.szene;
    // Die Teile werden flach: Erzeuger weg, die Rollen bleiben (wie bei jeder Direktbearbeitung)
    let flach = 0;
    for (const o of z.szene.objekte.values()) {
      if (!istRezeptTeil(o) || rezeptIdVon(o) !== rezept.id) continue;
      const { erzeuger: _e, ...rest } = o;
      void _e;
      szene = mitObjekt(szene, { ...rest, rollen: rollenLesen(o) });
      flach++;
    }
    szene = { ...szene, rezepte: rezepteVon(szene).filter((r) => r.id !== rezept.id) };
    mitHerkunft(fernHerkunft(kx), () => uebernehmen(`Rezept ‚${rezept.name}‘ gelöscht`, { szene, auswahl: z.auswahl }));
    return { ok: true, aktion: "loeschen", rezept: { id: rezept.id, name: rezept.name }, flach, stand: zustandStand() } as RezeptBild;
  });
}

// Kurzbild eines Rezepts (≤ 1 KB für die Liste)
export function rezeptKurz(s: Szene, r: Rezept, voll = false): Record<string, unknown> {
  const inst = instanzen(s, r);
  return {
    id: r.id,
    name: r.name,
    parameter: r.parameter.map((p) => ({ name: p.name, wert: p.wert, ...(p.min !== undefined && { min: p.min }), ...(p.max !== undefined && { max: p.max }), ...(p.einheit && { einheit: p.einheit }), ...(p.text && { text: p.text }) })),
    ergebnis: r.ergebnis,
    schritte: voll ? r.schritte : r.schritte.length,
    teile: inst.flatMap((i) => i.objekte.map((o) => o.name)),
    quelle: r.quelle,
    ...(r.version > REZEPT_VERSION && { nurLesbar: true }),
  };
}

export async function rezeptLesenFern(p: Params<"rezept.lesen">): Promise<RezeptBild> {
  return mitFernFehler(() => {
    const z = zustand.peek();
    if (p.id === undefined) {
      // Liste kurz wie szene.lesen (Parameternamen, Zahl der Teile), Seiten mit ab – die Einzelheiten liefert lesen {id}
      const alle = rezepteVon(z.szene);
      const ab = p.ab ?? 0;
      const rezepte = alle.slice(ab).map((r) => ({ id: r.id, name: r.name, parameter: r.parameter.map((q) => q.name), teile: instanzen(z.szene, r).reduce((n, i) => n + i.objekte.length, 0), ...(r.version > REZEPT_VERSION && { nurLesbar: true }) }));
      return { ok: true, rezepte, anzahl: alle.length, ...(ab && { ab }), stand: zustandStand() } as RezeptBild;
    }
    let rezept: Rezept;
    let teil: Koerper | undefined;
    try {
      rezept = rezeptSuchen(z.szene, p.id);
    } catch (e) {
      if (!(e instanceof FernFehler && e.kuerzel === "nicht_gefunden")) throw e;
      const o = objektRef(p.id);
      if (!istRezeptTeil(o)) throw e;
      teil = o;
      rezept = instanzVon(z.szene, o).rezept;
    }
    const werte = teil ? werteVon(teil, rezept) : undefined;
    return { ok: true, rezept: rezeptKurz(z.szene, rezept, p.detail === "voll"), ...(werte && { werte: kurzWerte(werte) }), stand: zustandStand() } as RezeptBild;
  });
}

// ── Direkt bearbeitet ──────────────────────────────────────────────────────────────────────────────

// Rezept-Teile, die `vorher` hatten und `jetzt` flach sind (Direktbearbeitung ohne Befehl-Erzeuger)
export function rezeptGeflacht(vorher: Szene, jetzt: Szene): Koerper[] {
  const aus: Koerper[] = [];
  for (const o of vorher.objekte.values()) {
    if (!istRezeptTeil(o)) continue;
    const n = jetzt.objekte.get(o.id);
    if (n && n.art === "koerper" && n.erzeuger?.art !== "rezept") aus.push(o);
  }
  return aus;
}

const VERBOTEN_TEXT = (o: Koerper, r: Rezept) => `„${o.name}“ gehört zu Rezept „${r.name}“ – rezept: "uebernehmen" hängt den Schritt an, "loesen" macht es flach`;

// Der Befehl wird ein Schritt des Rezepts, das Rezept spielt neu ab: EIN Schritt „Rezept ‚Halter‘: + Fase“. Der Schritt
// besteht nur aus Aliasen, Rollen und Abfragen (Tags und Ids wandelt rezept-schritt.ts um).
export interface SchrittAnhaengen {
  befehl: string;
  antworten?: Params<"befehl.ausfuehren">["antworten"];
  parameter?: Record<string, unknown>;
  auswahl?: Params<"befehl.ausfuehren">["auswahl"];
  teile: Koerper[]; // die angefassten Rezept-Teile
}
export interface Vorbereitet {
  alt: Rezept;
  neu: Rezept;
  name: string;
  warnungen: string[];
}
// Alles, was ohne Abspielen geht: Bezüge umwandeln, Regeln prüfen – scheitert es, sagt der Fehler warum (dann gibt es nur
// noch „Nein – Rezept lösen“)
export async function schrittVorbereiten(a: SchrittAnhaengen): Promise<Vorbereitet> {
  const szene = zustand.peek().szene;
  const rezepte = new Set(a.teile.map((t) => rezeptIdVon(t)));
  if (rezepte.size !== 1) throw new FernFehler("verboten", "Der Befehl fasst Teile von mehr als einem Rezept an – ein Rezept je Befehl", {});
  const { rezept, instanz } = instanzVon(szene, a.teile[0]!);
  lesbarPruefen(rezept);
  for (const t of a.teile) if (!instanz.objekte.includes(t)) throw new FernFehler("verboten", `Der Befehl fasst Teile verschiedener Exemplare von „${rezept.name}“ an – ein Exemplar je Befehl`, {});
  const b = bearbeitbar(a.teile[0], "rezept");
  if (!b.ok) throw new FernFehler("verboten", b.grund);
  // id → Alias der Ergebnisse dieses Exemplars
  const abbild = new Map(instanz.objekte.map((x) => [x.id, ergebnisVon(x)!]));
  const verschoben = instanz.objekte.some((x) => {
    const l = lageLesen(x.erzeuger?.parameter.lage);
    return l !== null && x.platzierung.some((v, i) => Math.abs(v - l[i]!) > 1e-9);
  });
  // gedreht: der Drehanteil von Platzierung × lage⁻¹ ist nicht die Einheit
  const gedreht = instanz.objekte.some((x) => {
    const l = lageLesen(x.erzeuger?.parameter.lage);
    if (!l) return false;
    const d = matMal(x.platzierung as Matrix4, invers(l as Matrix4));
    return [0, 1, 2, 4, 5, 6, 8, 9, 10].some((i) => Math.abs(d[i]! - (i % 5 === 0 ? 1 : 0)) > 1e-9);
  });
  const warnungen: string[] = [];
  const u: Umschreiber = {
    warnungen,
    alias(ref) {
      const id = objektRef(ref).id;
      const al = abbild.get(id);
      if (!al) throw new FernFehler("params", `Rezept „${rezept.name}“ ist abgeschlossen – „${objektRef(ref).name}“ gehört nicht dazu (nur ${[...abbild.values()].join(", ")})`, { probleme: [{ pfad: "auswahl", text: "gehört nicht zum Rezept" }] });
      return al;
    },
  };
  const auswahl = a.auswahl ?? { objekte: a.teile.map((t) => t.id) };
  const schritt = await befehlSchritt({ id: a.befehl, antworten: a.antworten, parameter: a.parameter as never, auswahl }, u);
  if (gedreht && hatRichtungen(schritt)) throw new FernFehler("verboten", `„${a.teile[0]!.name}“ ist aus seiner Rezept-Lage gedreht – der Bezug geht über eine Richtung (Normale, Achse, extrem), die in Rezept-Koordinaten eine andere Fläche träfe: eine Rolle nehmen, erst zurückdrehen oder rezept: "loesen"`, {});
  if (verschoben && hatPunkte(schritt)) throw new FernFehler("verboten", `„${a.teile[0]!.name}“ ist aus seiner Rezept-Lage verschoben – ein Schritt mit Punkten gilt in Rezept-Koordinaten: erst zurückschieben oder rezept: "loesen"`, {});
  const befehlName = befehl(a.befehl)?.name ?? a.befehl;
  const neu = Rezept.parse({ ...rezept, schritte: [...rezept.schritte, schritt], lage: undefined });
  delete neu.lage;
  try {
    rezeptPruefenAlles(neu);
  } catch (e) {
    throw alsFernFehler(e);
  }
  return { alt: rezept, neu, name: `Rezept ‚${rezept.name}‘: + ${befehlName}`, warnungen };
}

export async function schrittAnhaengen(a: SchrittAnhaengen, kx: FernKontext, o: { vomNutzer?: boolean; herkunft?: Auftrag["herkunft"] } = {}): Promise<Abgespielt> {
  const v = await schrittVorbereiten(a);
  return fassungErsetzen(v.alt, v.neu, kx, { name: v.name, warnungen: v.warnungen, ...(o.vomNutzer && { vomNutzer: true }), ...(o.herkunft && { herkunft: o.herkunft }) });
}

// Der Haken um befehl.ausfuehren (methoden-befehl.ts)
async function befehlMitRezept(p: Params<"befehl.ausfuehren">, kx: FernKontext, lauf: BefehlLauf): Promise<BefehlErgebnis> {
  const szene0 = zustand.peek().szene;
  offenAufraeumen(kx.client.id); // ist der gemerkte offene Lauf schon zu Ende (Esc, Frist …), seine Marke freigeben
  if (p.pruefen === true || ![...szene0.objekte.values()].some(istRezeptTeil)) return lauf(p, kx);
  // Die Rezept-Teile, die der Aufruf nennt (Auswahl, Parameter, Antworten; ohne Auswahl die aktuelle)
  const genannt = () => {
    const ids = new Set<string>();
    for (const ref of [...objektRefs({ auswahl: p.auswahl, parameter: p.parameter, antworten: p.antworten })]) {
      try {
        if (!ALIAS_BEZUG.test(ref)) ids.add(objektRef(ref).id);
      } catch {
        /* unbekannte Bezüge meldet der Befehl selbst */
      }
    }
    if (!p.auswahl?.objekte && !p.auswahl?.teile) for (const id of zustand.peek().auswahl.objekte) ids.add(id);
    return [...ids].map((id) => szene0.objekte.get(id)).filter(istRezeptTeil);
  };
  if (p.offenLassen === true && p.rezept !== "loesen") {
    // Ein offener Befehl übernimmt erst mit späteren Antworten – dann lässt sich nicht mehr fragen. Nennt er ein Rezept-Teil,
    // braucht er darum schon jetzt rezept: "loesen" (uebernehmen geht nur mit allen Antworten in einem Aufruf).
    const teile = genannt();
    if (teile.length) {
      const rez = rezepteVon(szene0).find((x) => x.id === rezeptIdVon(teile[0]!));
      throw new FernFehler("verboten", `${VERBOTEN_TEXT(teile[0]!, rez ?? ({ name: "?" } as Rezept))} – mit offenLassen nur "loesen" (uebernehmen braucht alle Antworten in einem Aufruf)`, { rezept: "loesen" });
    }
  }
  if (p.rezept === "uebernehmen" && p.offenLassen !== true) {
    const teile = genannt();
    if (teile.length) {
      standPruefen(p.erwarteterStand);
      befehlFrei(`${p.id} als Rezept-Schritt`);
      await kernNoetig(kx);
      const r = await mitFernFehler(() => schrittAnhaengen({ befehl: p.id, antworten: p.antworten, parameter: p.parameter, auswahl: p.auswahl, teile }, kx));
      const szene = zustand.peek().szene;
      const ids2 = r.ids.filter((id) => szene.objekte.has(id));
      const voll = {
        status: "fertig",
        befehl: p.id,
        neu: [],
        geaendert: ids2,
        entfernt: [],
        objekte: ids2.map((id) => objektBild(szene.objekte.get(id)!)),
        verbraucht: p.antworten?.length ?? 0,
        warnungen: [`Als Schritt ins Rezept ‚${r.rezept.name}‘ übernommen`, ...(r.ergebnis.warnungen ?? []), ...r.warnungen],
        auswahl: auswahlBild(zustand.peek().auswahl),
        stand: zustandStand(),
      } as BefehlErgebnis;
      return (await befehlAusgabe(voll, p.ausgabe, null)) as BefehlErgebnis;
    }
  }
  // Normal ausführen; wird dabei ein Rezept-Teil flach, entscheidet rezept: loesen – sonst zurück und verboten. Bis dieser
  // Aufruf zu Ende ist, ein Ablauf (marken.ts); bleibt der Befehl offen, behält die Marke ihre Frist, und erst der Aufruf, der
  // ihn beendet, kann wieder zurücksetzen (antwortenMitRezept) – dazwischen arbeitet der Nutzer frei
  const m = markeSetzen({ name: `${p.id} (Rezept-Prüfung)`, ...(p.offenLassen === true && { dauerMs: 6 * 3600 * 1000 }) });
  ablaufAnmelden(m, { kx });
  let bleibt = false;
  try {
    const r = await lauf(p, kx);
    const flach = rezeptGeflacht(szene0, zustand.peek().szene);
    // Offen geblieben (wartet): die Prüfung folgt, wenn befehl.antworten den Lauf beendet – die Marke bleibt so lange
    const offen = r.status === "wartet" ? offenerLaufVon(kx.client.id) : null;
    if (!flach.length && offen && p.rezept !== "loesen") {
      const client = kx.client.id;
      offenVergessen(client);
      offeneLaeufe.set(client, { marke: m, szene0, lauf: offen });
      bleibt = true;
      // Endet der Lauf ohne befehl.antworten (Esc, Frist, Client getrennt), die Marke gleich freigeben – sie hielte sonst
      // bis zu 6 h die Handles der Szene von damals
      void laufEnde(offen).then(() => queueMicrotask(() => offenAufraeumen(client)));
      return r;
    }
    if (!flach.length) return r;
    if (p.rezept === "loesen") {
      const hinweis = `Rezept gelöst – die Änderung ist nicht im Rezept (${flach.map((o) => `„${o.name}“`).join(", ")} ist jetzt flach)`;
      (r as { warnungen?: string[] }).warnungen = [hinweis, ...((r as { warnungen?: string[] }).warnungen ?? [])];
      return r;
    }
    const z = zurueckZurMarke(m, kx);
    const rez = rezepteVon(szene0).find((x) => x.id === rezeptIdVon(flach[0]!));
    throw new FernFehler("verboten", `${VERBOTEN_TEXT(flach[0]!, rez ?? ({ name: "?" } as Rezept))}${z.ok ? " – nichts geändert" : ` – ACHTUNG: nicht zurückgesetzt (${z.grund})`}`, { zurueckgesetzt: z.ok, rezept: "uebernehmen|loesen" });
  } finally {
    if (!bleibt) markeLoesen(m);
    ablaufAbmelden(m);
  }
}

// Offene Fernläufe (offenLassen ohne rezept: "loesen") je Client: Marke und Szene beim Start
const offeneLaeufe = new Map<number, { marke: ReturnType<typeof markeSetzen>; szene0: Szene; lauf: object | null }>();
function offenVergessen(client: number) {
  const o = offeneLaeufe.get(client);
  if (o) markeLoesen(o.marke);
  offeneLaeufe.delete(client);
}
// Nur vergessen, wenn der gemerkte Lauf nicht mehr offen ist – ein abgelehnter neuer Befehl (belegt) lässt ihn laufen.
// Während befehl.antworten den Lauf beendet, prüft der Haken selbst (er braucht die Marke noch zum Zurücksetzen).
const antwortetGerade = new Set<number>();
function offenAufraeumen(client: number, ausAntworten = false) {
  const o = offeneLaeufe.get(client);
  if (!o || (!ausAntworten && antwortetGerade.has(client))) return;
  if (o.lauf !== offenerLaufVon(client)) offenVergessen(client);
}
// Für Tests und Status: wie viele offene Läufe eine Rezept-Prüfung (Marke) halten
export const offeneRezeptPruefungen = (): number => offeneLaeufe.size;

// Der Haken um befehl.antworten: endet der offene Lauf und ist dabei ein Rezept-Teil flach geworden, zurück zum Start des
// Laufs und verboten – wie in einem Aufruf (dort hätte es rezept: "loesen" gebraucht)
async function antwortenMitRezept(p: Params<"befehl.antworten">, kx: FernKontext, lauf: (p: Params<"befehl.antworten">, kx: FernKontext) => Promise<BefehlErgebnis>): Promise<BefehlErgebnis> {
  const o = offeneLaeufe.get(kx.client.id);
  if (!o) return lauf(p, kx);
  if (o.lauf === null) {
    offenVergessen(kx.client.id); // nichts zu prüfen
    return lauf(p, kx);
  }
  // Endet der Lauf mit diesem Aufruf, setzt er womöglich zurück: bis der Aufruf zu Ende ist, ein Ablauf (marken.ts)
  ablaufAnmelden(o.marke, { kx });
  try {
    let r: BefehlErgebnis;
    antwortetGerade.add(kx.client.id);
    try {
      r = await lauf(p, kx);
    } catch (e) {
      offenAufraeumen(kx.client.id, true); // eine abgelehnte Antwort lässt den Lauf offen; endete er, ist die Marke frei
      throw e;
    } finally {
      antwortetGerade.delete(kx.client.id);
    }
    if (r.status === "wartet") return r;
    offeneLaeufe.delete(kx.client.id);
    try {
      const flach = rezeptGeflacht(o.szene0, zustand.peek().szene);
      if (!flach.length) return r;
      const z = zurueckZurMarke(o.marke, kx);
      const rez = rezepteVon(o.szene0).find((x) => x.id === rezeptIdVon(flach[0]!));
      throw new FernFehler("verboten", `${VERBOTEN_TEXT(flach[0]!, rez ?? ({ name: "?" } as Rezept))} – mit offenLassen nur "loesen" (schon in befehl.ausfuehren)${z.ok ? " – nichts geändert" : ` – ACHTUNG: nicht zurückgesetzt (${z.grund})`}`, { zurueckgesetzt: z.ok, rezept: "loesen" });
    } finally {
      markeLoesen(o.marke);
    }
  } finally {
    ablaufAbmelden(o.marke);
  }
}

// ── Regal (Nutzerordner, über den Preload) ───────────────────────────────────────────────────────────────

export interface RegalEintrag {
  id: string;
  name: string;
  parameter: string[];
  quelle?: { client: string; datum: string };
  ungueltig?: string;
}
export interface RegalLeser {
  liste(): Promise<RegalEintrag[]>;
  lesen(id: string): Promise<Rezept>;
  schreiben(r: Rezept, ueberschreiben: boolean): Promise<void>;
}
// Der rohe Weg zu den Dateien (Preload oder in Tests das Modul electron/rezepte-regal.cjs): Texte und { ok }-Antworten
export interface RegalRoh {
  liste(): Promise<RegalAntwort<RegalEintrag[]>>;
  lesen(id: string): Promise<RegalAntwort<string>>;
  schreiben(id: string, text: string, ueberschreiben: boolean): Promise<RegalAntwort<undefined>>;
}
function regalWert<T>(r: RegalAntwort<T>, id?: string): T {
  if (r.ok) return r.wert;
  const kuerzel = r.code === "datei_existiert" ? "datei_existiert" : r.code === "nicht_gefunden" ? "nicht_gefunden" : r.code === "zu_gross" ? "zu_gross" : r.code === "params" ? "params" : "intern";
  throw new FernFehler(kuerzel, r.text, kuerzel === "datei_existiert" ? { pfad: id ?? "" } : kuerzel === "nicht_gefunden" ? { was: "rezept", id: id ?? "" } : {});
}
// Regal-Dateien sind Daten wie fremde Projekte: erst das Schema, dann die Regel „abgeschlossen“ und die Namen – erst dann
// ist es ein Rezept. Abgespielt wird nie von selbst, nur auf ausdrückliches Anlegen.
// Dateiname im Regal: die Rezept-Id, wenn sie passt (A–Z, a–z, 0–9, _ und -, kein Windows-Gerätename); sonst bereinigt mit
// kurzer Prüfsumme der echten Id (die bleibt in der Datei) – so lässt sich auch ein Rezept aus einem fremden Projekt ablegen
export function regalId(id: string): string {
  const passt = /^[A-Za-z0-9_-]{1,64}$/.test(id) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id);
  if (passt) return id;
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return `r-${id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 50)}-${h.toString(16).padStart(8, "0")}`;
}

export function regalAus(roh: RegalRoh): RegalLeser {
  return {
    async liste() {
      return regalWert(await roh.liste());
    },
    async lesen(id) {
      const text = regalWert(await roh.lesen(id), id);
      let j: unknown;
      try {
        j = JSON.parse(text);
      } catch {
        throw new FernFehler("params", `Regal-Rezept „${id}“ ist kein gültiges JSON`, { probleme: [{ pfad: `regal:${id}`, text: "kein JSON" }] });
      }
      const r = Rezept.safeParse(j);
      if (!r.success) throw new FernFehler("params", `Regal-Rezept „${id}“ passt nicht – ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, { probleme: r.error.issues.slice(0, 5).map((i) => ({ pfad: `regal:${id}.${i.path.join(".")}`, text: i.message })) });
      try {
        lesbarPruefen(r.data);
        rezeptPruefenAlles(r.data);
      } catch (e) {
        throw alsFernFehler(e);
      }
      return r.data;
    },
    async schreiben(r, ueberschreiben) {
      const { lage: _l, ...ohneLage } = r; // die Lage gehört dem einzelnen Teil, nicht der Vorlage
      void _l;
      regalWert(await roh.schreiben(regalId(r.id), JSON.stringify(ohneLage), ueberschreiben), r.name);
    },
  };
}
async function rezeptAblegenFern(p: Params<"rezept.ablegen">): Promise<RezeptBild> {
  return mitFernFehler(async () => {
    const regal = regalLeser;
    if (!regal) throw new FernFehler("nicht_gebaut", "Das Rezept-Regal gibt es in dieser Instanz nicht (kein Nutzerordner)", { id: "rezept.regal" });
    const rezept = rezeptSuchen(zustand.peek().szene, p.id);
    await regal.schreiben(rezept, p.ueberschreiben === true);
    return { ok: true, aktion: "ablegen", rezept: { id: rezept.id, name: rezept.name }, stand: zustandStand() } as RezeptBild;
  });
}
async function rezeptRegalFern(p: Params<"rezept.regal">): Promise<RezeptBild> {
  return mitFernFehler(async () => {
    const regal = regalLeser;
    if (!regal) throw new FernFehler("nicht_gebaut", "Das Rezept-Regal gibt es in dieser Instanz nicht (kein Nutzerordner)", { id: "rezept.regal" });
    const alle = await regal.liste();
    const ab = p.ab ?? 0;
    return { ok: true, rezepte: alle.slice(ab), anzahl: alle.length, ...(ab && { ab }), stand: zustandStand() } as RezeptBild;
  });
}
let regalLeser: RegalLeser | undefined;
export const regalSetzen = (r: RegalLeser | undefined): void => void (regalLeser = r);
export const regalHolen = (): RegalLeser | undefined => regalLeser;

// ── Weg des Nutzers (Panel, Umschalt+E) ──────────────────────────────────────────────────────────────────
// Das Abspielen startet eigene Befehle und läuft darum NACH dem Panel-Befehl. Scheitert es, merkt sich die Oberfläche die
// versuchten Werte und den Grund und öffnet das Panel neu – der Grund steht dann am Feld.
const versuche = new Map<string, { werte: Record<string, number>; fehler: string }>();
export const rezeptVersuch = (id: string) => versuche.get(id);
export const rezeptVersuchLoeschen = (id: string): void => void versuche.delete(id);
export const nutzerKontext = (): FernKontext => ({ methode: "rezept.setzen", signal: new AbortController().signal, client: { id: 0, name: "Nutzer", cwd: null }, zeitlimitMs: 0 });

export async function rezeptSetzenNutzer(id: string, werte: Record<string, number>): Promise<void> {
  const kx = nutzerKontext();
  try {
    const z = zustand.peek();
    const o = z.szene.objekte.get(id);
    if (!istRezeptTeil(o)) return;
    const { rezept, instanz } = instanzVon(z.szene, o);
    befehlFrei("Rezept neu abspielen");
    await kernNoetig(kx);
    const neu = werteBilden(rezept, werte, werteVon(o, rezept));
    const r = await setzenAbspielen({ teil: o, rezept, instanz, neu, herkunft: { quelle: "nutzer" }, vomNutzer: true }, kx);
    if (typeof r.geaendert === "string") meldung.value = { text: `Rezept ‚${rezept.name}‘: ${r.geaendert}`, art: "info" };
  } catch (e) {
    const f = fehlerBild(alsFernFehler(e));
    if (f.kuerzel === "abgebrochen") {
      meldung.value = { text: f.text, art: "info" }; // Esc: zurückgesetzt, kein Panel
      return;
    }
    versuche.set(id, { werte, fehler: f.text });
    meldung.value = { text: f.text, art: "fehler" };
    void starten("erzeuger.bearbeiten", { quelle: "nutzer", parameter: { id } });
  }
}

let angemeldet = false;
// Einmal (app/fernsteuerung.ts, nach methodenStapelAnmelden)
export function methodenRezeptAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("rezept.anlegen", (p, kx) => rezeptAnlegenFern(p, kx, regalLeser));
  methodeAnmelden("rezept.setzen", (p, kx) => rezeptSetzenFern(p, kx));
  methodeAnmelden("rezept.aendern", (p, kx) => rezeptAendernFern(p, kx));
  methodeAnmelden("rezept.loeschen", (p, kx) => rezeptLoeschenFern(p, kx));
  methodeAnmelden("rezept.lesen", (p) => rezeptLesenFern(p));
  methodeAnmelden("rezept.ablegen", (p) => rezeptAblegenFern(p));
  methodeAnmelden("rezept.regal", (p) => rezeptRegalFern(p));
  // erzeuger.setzen auf ein Rezept-Teil (formwerk_erzeuger) = rezept.setzen
  rezeptBefehlHaken.f = befehlMitRezept;
  rezeptAntwortenHaken.f = antwortenMitRezept;
  rezeptSetzen.f = async (p, kx) => {
    const r = await rezeptSetzenFern({ id: p.id, parameter: p.parameter as Params<"rezept.setzen">["parameter"], ...(p.pruefen && { pruefen: true }), ...(p.erwarteterStand !== undefined && { erwarteterStand: p.erwarteterStand }), ...(p.ausgabe && { ausgabe: p.ausgabe }) }, kx);
    const objekte = (r.objekte as unknown[]) ?? [];
    const geaendert = objekte.map((x) => (typeof x === "string" ? x : (x as { id: string }).id));
    const szene = zustand.peek().szene;
    return {
      id: p.id,
      geaendert,
      objekte: geaendert.flatMap((id) => {
        const o = szene.objekte.get(id);
        return o ? [objektBild(o)] : [];
      }),
      info: typeof r.geaendert === "string" ? [{ wert: r.geaendert }] : [],
      hinweise: (r.warnungen as string[] | undefined) ?? [],
      stand: r.stand,
    };
  };
}
