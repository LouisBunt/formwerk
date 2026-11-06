import { rollenLesen } from "../szene/rollen.ts";
import { oeffentlicheParameter } from "../fern/kurzform.ts";
// Gemeinsamer Ablauf der Erzeuger (Plan „Ideen 1–10“ §2.1/§2.2 G1, §1.3 Nr. 2–5, 7, 9, 12, 14–16, §5.3; Paket W1-6).
//
// erzeugerLauf(k, def, {bearbeite?}) – neu oder bearbeiten im Befehlsrahmen:
// - Vorbelegung: neu = Vorgaben (Startwerte), darüber „zuletzt benutzt“ (G16 vorgabenLesen); bearbeiten = Parameter
//   des Objekts (migriert).
// - Fragen: Felder und Gruppen tragen den Parameternamen als Id und zeigen den aktuellen Wert (§1.3 Nr. 4: Enter
//   unverändert = fertig, die Gleichheitsregel macht der Rahmen). Eine Antwort, die Schema oder Plan nicht nehmen,
//   lehnt der Befehl ab (k.ablehnen) – der letzte gültige Stand bleibt.
// - Plan (rein) und Bau (Kern) mit Vorschau „neueste gewinnt“ (befehle/vorschau.ts): der Kern rechnet nur nach einer
//   Antwort, nie bei Mausbewegung (§1.3 Nr. 9). Mehrere Teile zeigt die Vorschau bis G4 als EIN vereintes Handle
//   (Behelf §1.3 Nr. 5). Überholte Vorschauen gibt der Lauf sofort frei – nach der Eigentumsregel (G5).
// - Übernehmen als EIN Verlaufsschritt: IDs, Namen, Platzierung, Gruppe und Farben der vorhandenen Teile bleiben;
//   Flächenfarben, Maße und Teilauswahl auf Tags, die es nicht mehr gibt, fallen mit Hinweis weg. Satz/Paar/Serie:
//   satz {id, rolle, partner} + Szenengruppe; flache, gelöschte, mehrdeutige und gesperrte (skalierte …) Partner
//   bleiben unangetastet und im Satz genannt, ihre Rolle entsteht nicht neu (satz.ts, satzPruefen).
//   Bezugsflächen (G12), starre Druckeinheiten und druckOben (G15). Seit 0.8.6 ohne Profil-Schnappschuss (F13).
// erzeugerAusfuehrung(def): die Ausführung für den Befehl eines Erzeugers – mit genau einem Objekt seiner Art in der
// Auswahl bearbeitet er es (Bearbeiten-Einstieg a, §1.3 Nr. 2), k.parameter {bearbeite} bzw. {setzen} von außen.
// erzeugerBearbeitenAusfuehrung: „Erzeuger bearbeiten“ (Umschalt+E) verteilt nach erzeuger.art (Einstieg b).
// erzeugerMethodenAnmelden: Fern-Methode erzeuger.setzen – Parameter setzen und ohne Dialog neu rechnen.
// Regler-Redo (W2b-2, Blenders „Adjust Last Operation“, referenzen/blender/erkenntnisse/04 §3.1): „Parameter ändern“
// direkt nach dem Lauf eines Erzeugers ersetzt dessen Verlaufsschritt statt einen neuen anzulegen (letzterErzeugerLauf).
//
// Teile ohne Satz: ein einzelnes Objekt entspricht dem ERSTEN Teil des Baus (der Hauptteil steht vorn). Kommen beim
// Bearbeiten Teile dazu (z. B. Deckel an), liegen sie relativ zum ersten wie im Bau angeordnet.

import { vorschauListe, vorschauErsetztListe, vorschauErsetzt, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { erzeugerParameter } from "../fern/erzeuger-parameter.ts";
import { planBauen } from "../fern/live-plan.ts";
import { stand, zustand, uebernehmen as zustandUebernehmen } from "../app/zustand.ts";
import { Abbruch, abbrechen, type Antwort, feldId, type InfoZeile, type Kontext, leistenText, leistenZahlen, type LaufErgebnis, meldung, starten } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl, skriptSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import type { Erzeuger } from "../daten/schema.ts";
import { befehlFrei, kernNoetig, objektBild, standPruefen } from "../fern/methoden-szene.ts";
import type { ErzeugerSetzenBild, Params } from "../fern/protokoll.ts";
import { FernFehler, type FernKontext, methodeAnmelden } from "../fern/verteiler.ts";
import type { Handle, Matrix4, Tag } from "../kern2/protokoll.ts";
import { type Auswahl, mitObjekt, neueId, ohneObjekte, type Szene, type Zustand } from "../szene/szene.ts";
import { invers, matMal } from "../werkzeuge/mathe.ts";
import { merkmaleUebernehmen } from "../werkzeuge/merkmale.ts";
import { type Sitzung, Werkzeugbau, werkzeugbauFuer } from "../werkzeuge/werkzeugbau.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { bearbeitbar } from "./registry.ts";
import { type SatzAufloesung, satzAufloesen, satzFelder, type SatzKoerper } from "./satz.ts";
import type { BauErgebnis, BeliebigerErzeuger, Fragen, Parameter, PlanErgebnis, TeilErgebnis } from "./typen.ts";

// ── Parameter ──────────────────────────────────────────────────────────────────────────────────────────────

const schemaFehler = (issues: readonly { path: readonly PropertyKey[]; message: string }[]) => {
  const i = issues[0];
  return { grund: `${i?.path.length ? `${String(i.path[0])}: ` : ""}${i?.message ?? "ungültig"}`, feld: i?.path.length ? String(i.path[0]) : undefined };
};

// Startwerte eines neuen Erzeugers: seine Vorgaben (Startwerte), darüber die gemerkten Werte (nur bekannte Namen, und
// nur, was das Schema nimmt – ein veralteter Wert fällt einzeln weg)
export function startParameter(def: BeliebigerErzeuger): Parameter {
  const basis = def.schema.parse(def.vorgaben());
  let gemerkt: Parameter = {};
  try {
    gemerkt = vorgabenLesen(def.befehl);
  } catch {
    /* ungültige Befehls-Id: dann ohne Gemerktes */
  }
  const alle = { ...basis, ...Object.fromEntries(Object.entries(gemerkt).filter(([k]) => Object.hasOwn(basis, k))) };
  const r = def.schema.safeParse(alle);
  if (r.success) return r.data;
  let p = basis;
  for (const [k, v] of Object.entries(gemerkt)) {
    if (!Object.hasOwn(basis, k)) continue;
    const t = def.schema.safeParse({ ...p, [k]: v });
    if (t.success) p = t.data;
  }
  return p;
}

// Plan rechnen (rein); eine Ausnahme im Plan wird zur Ablehnung
export function planen(def: BeliebigerErzeuger, p: Parameter): PlanErgebnis<unknown> {
  try {
    return def.plan(p);
  } catch (e) {
    return { ok: false, fehler: e instanceof Error ? e.message : String(e) };
  }
}

// Felder zeigen den aktuellen Wert ihres Parameters, Gruppen die gewählte Option
export function fragenMitWerten(f: Fragen, p: Parameter): Fragen {
  const felder = f.felder.map((x) => {
    const id = feldId(x);
    if (!Object.hasOwn(p, id)) return x;
    const v = p[id];
    if (typeof v === "number") return { ...x, wert: v };
    if (typeof v === "string") return { ...x, text: v };
    if (typeof v === "boolean") return { ...x, an: v };
    return x;
  });
  const gruppen = f.gruppen?.map((g) => (Object.hasOwn(p, g.id) ? { ...g, optionen: g.optionen.map((o) => ({ ...o, an: String(p[g.id]) === o.wert })) } : g));
  return { ...f, felder, ...(gruppen && { gruppen }) };
}

// Eine Antwort auf die Fragen in neue Parameter umsetzen (geprüft mit dem Schema)
export function antwortAnwenden(def: BeliebigerErzeuger, f: Fragen, p: Parameter, a: Antwort): { ok: true; p: Parameter } | { ok: false; grund: string } {
  const neu: Record<string, unknown> = { ...p };
  const setzen = (id: string, v: unknown) => {
    if (!Object.hasOwn(p, id)) return `„${id}“ ist kein Parameter von ${def.name}`;
    const alt = p[id];
    neu[id] = typeof alt === "boolean" && typeof v === "string" ? v === "an" || v === "true" || v === "ja" : typeof alt === "number" && typeof v === "string" ? Number(v.replace(",", ".")) : v;
    return null;
  };
  let grund: string | null = null;
  switch (a.art) {
    case "werte": {
      const felder = leistenZahlen(f);
      a.werte.forEach((w, i) => (grund ??= felder[i] ? setzen(feldId(felder[i]), w) : `Nur ${felder.length} Zahlenfelder`));
      break;
    }
    case "feld":
      grund = setzen(a.feld, a.wert);
      break;
    case "text": {
      const t = leistenText(f);
      grund = t ? setzen(feldId(t), a.text) : "Kein Textfeld";
      break;
    }
    case "wahl":
      grund = a.gruppe && f.gruppen?.some((g) => g.id === a.gruppe) ? setzen(a.gruppe, a.wert) : `Option „${a.wert}“ gibt es hier nicht`;
      break;
    default:
      grund = `${def.name} nimmt keine Punkte oder Achsen – Maße in die Felder tippen`;
  }
  if (grund) return { ok: false, grund };
  if (a.art === "wahl" && a.gruppe) Object.assign(neu, gekoppelt(def, a.gruppe, neu[a.gruppe]));
  else if (a.art === "feld") Object.assign(neu, gekoppelt(def, a.feld, neu[a.feld]));
  const r = def.schema.safeParse(neu);
  return r.success ? { ok: true, p: r.data } : { ok: false, grund: schemaFehler(r.error.issues).grund };
}

// Zahlenwerte, die eine Wahl setzt (ErzeugerDef.kopplung) – z. B. Passung „eng“ → Spiel 0,15
export function gekoppelt(def: Pick<BeliebigerErzeuger, "kopplung">, gruppe: string, wert: unknown): Parameter {
  const k = def.kopplung?.[gruppe]?.[String(wert)];
  return k ? { ...k } : {};
}
// Für „setzen“ ohne Dialog: eine geänderte Wahl setzt ihre Zahlen, außer sie stehen selbst im Auftrag
export function kopplungAnwenden(def: Pick<BeliebigerErzeuger, "kopplung">, alt: Readonly<Parameter>, auftrag: Readonly<Parameter>): Parameter {
  const neu: Parameter = { ...alt, ...auftrag };
  for (const [gruppe, wert] of Object.entries(auftrag))
    if (alt[gruppe] !== wert) for (const [k, v] of Object.entries(gekoppelt(def, gruppe, wert))) if (!Object.hasOwn(auftrag, k)) neu[k] = v;
  return neu;
}

// ── Zuordnung Teile ↔ Objekte ──────────────────────────────────────────────────────────────────────────────

export interface Zuordnung {
  teil: TeilErgebnis;
  objekt?: SatzKoerper; // vorhandenes Objekt (bearbeiten) – sonst neu
  platzierung: Matrix4; // vorhandene Platzierung bzw. für neue Teile
}

// Rolle → Objekt; ein Objekt ohne Satz ist das erste Teil. Neue Rollen entstehen relativ zum ersten zugeordneten Teil –
// außer wenn Partner verloren sind (gelöscht/flach/mehrdeutig): dann wäre nicht zu unterscheiden, ob Louis das Teil
// gelöscht hat, und es entsteht nicht neu. Vorhandene Teile ohne Rolle im Bau entfallen.
export function teileZuordnen(ziel: SatzAufloesung | null, teile: readonly TeilErgebnis[]): { liste: Zuordnung[]; entfallen: SatzKoerper[]; ausgelassen: TeilErgebnis[]; hinweise: string[] } {
  if (!ziel) return { liste: teile.map((teil) => ({ teil, platzierung: teil.anordnung })), entfallen: [], ausgelassen: [], hinweise: [] };
  const nachRolle = new Map<string, SatzKoerper>();
  for (const m of ziel.mitglieder) {
    const r = m.erzeuger?.satz?.rolle;
    if (r !== undefined) nachRolle.set(r, m);
  }
  if (!ziel.satzId && teile.length) nachRolle.set(teile[0].rolle, ziel.objekt);
  const verloren = ziel.flach.length + ziel.fehlend.length + ziel.mehrdeutig.length > 0;
  const liste: Zuordnung[] = [];
  const offen: TeilErgebnis[] = [];
  const genutzt = new Set<string>();
  for (const teil of teile) {
    const m = nachRolle.get(teil.rolle);
    if (m && !genutzt.has(m.id)) {
      genutzt.add(m.id);
      liste.push({ teil, objekt: m, platzierung: m.platzierung });
    } else offen.push(teil);
  }
  const bezug = liste[0];
  const ausgelassen: TeilErgebnis[] = [];
  const hinweise: string[] = [];
  for (const teil of offen) {
    if (verloren) {
      ausgelassen.push(teil);
      hinweise.push(`Teil „${teil.name}“ nicht neu angelegt – ein Partner ist gelöscht, flach oder mehrdeutig`);
      continue;
    }
    const platzierung = bezug ? matMal(bezug.platzierung, matMal(invers(bezug.teil.anordnung), teil.anordnung)) : teil.anordnung;
    liste.push({ teil, platzierung });
  }
  const entfallen = ziel.mitglieder.filter((m) => !genutzt.has(m.id));
  for (const m of entfallen) hinweise.push(`Teil „${m.name}“ entfällt`);
  return { liste, entfallen, ausgelassen, hinweise };
}

// ── Übernehmen ─────────────────────────────────────────────────────────────────────────────────────────────

export interface Uebernahme {
  zustand: Zustand;
  geaendert: string[]; // Objekte des Satzes danach (bearbeitet und neu)
  neu: string[];
  entfernt: string[];
  hinweise: string[];
}

function nummeriert(s: Szene, name: string, vorhanden: Iterable<string> = [...s.objekte.values()].map((o) => o.name)) {
  const namen = new Set(vorhanden);
  let n = 1;
  while (namen.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

type TagsVon = (h: Handle) => Promise<Set<Tag>>;

// Den neuen Zustand bauen (ohne ihn zu übernehmen). `tagsVon` liefert die Tags eines neuen Handles (Kern-info) – nur
// gefragt, wenn an einem vorhandenen Teil Flächenfarben, Maße oder Teilauswahl hängen.
export async function uebernahmeBauen(z: Zustand, def: BeliebigerErzeuger, p: Parameter, bau: BauErgebnis, ziel: SatzAufloesung | null, tagsVon: TagsVon): Promise<Uebernahme> {
  const zo = teileZuordnen(ziel, bau.teile);
  if (!zo.liste.length) throw new Error(`${def.name}: kein Teil zum Übernehmen`);
  const hinweise = [...(ziel?.hinweise ?? []), ...zo.hinweise, ...bau.hinweise];
  const ids = zo.liste.map((e) => e.objekt?.id ?? neueId());
  // Verlorene Partner (gelöscht, flach, mehrdeutig, gesperrt) bleiben im Satz genannt: so behält ein übrig gebliebenes
  // Teil Satz-Id und Rolle, das nächste Bearbeiten ordnet es wieder richtig zu, und die verlorene Rolle entsteht auch
  // dann nicht neu (GPT-Fund W1-6: sonst würde ein Deckel ohne Boden beim zweiten Bearbeiten zum Boden)
  const verloren = ziel ? [...ziel.fehlend, ...ziel.flach.map((o) => o.id), ...ziel.mehrdeutig.map((o) => o.id)] : [];
  const satzId = zo.liste.length > 1 || verloren.length ? (ziel?.satzId ?? neueId("s")) : null;
  const satz = satzId ? satzFelder(zo.liste.map((e, i) => ({ id: ids[i], rolle: e.teil.rolle })), satzId) : null;
  if (satz) for (const f of satz.values()) f.partner.push(...verloren.filter((id) => !f.partner.includes(id)));
  let szene: Szene = z.szene;
  let gruppe = zo.liste.find((e) => e.objekt?.gruppe)?.objekt?.gruppe;
  if (zo.liste.length > 1 && !gruppe) {
    gruppe = neueId("g");
    const namen = szene.gruppen.map((g) => g.name);
    szene = { ...szene, gruppen: [...szene.gruppen, { id: gruppe, name: nummeriert(szene, def.name, namen), offen: true }] };
  }
  const masse = [...z.szene.objekte.values()].filter((o) => o.art === "mass");
  const weg = new Set<string>(zo.entfallen.map((m) => m.id));
  let teilauswahl = z.auswahl.teile;
  let farbenWeg = 0;
  const masseVorher = weg.size;
  const einheiten = new Map<string, string>();
  for (const [i, e] of zo.liste.entries()) {
    const t = e.teil;
    const erzeuger: Erzeuger = {
      art: def.art,
      version: def.version,
      parameter: { ...p },
      ...(satz && { satz: satz.get(ids[i])! }),
      ...(t.bezuege?.length && { bezugsFlaechen: t.bezuege.map((b) => ({ tag: b.tag, rolle: b.rolle, rahmen: b.rahmen })) }),
    };
    let einheit = e.objekt?.einheit;
    if (t.einheit) {
      einheit = einheiten.get(t.einheit) ?? einheit ?? neueId("e");
      einheiten.set(t.einheit, einheit);
    }
    const druck = { ...(t.druckOben && { druckOben: t.druckOben }), ...(einheit && { einheit }) };
    if (e.objekt) {
      const alt = e.objekt;
      let flaechenFarben = alt.flaechenFarben;
      if (alt.handle !== t.handle) {
        const brauchtTags = alt.flaechenFarben.length > 0 || masse.some((m) => m.ziele.some((x) => x.objekt === alt.id && x.tag !== undefined)) || teilauswahl.some((x) => x.objekt === alt.id);
        if (brauchtTags) {
          const tags = await tagsVon(t.handle);
          flaechenFarben = alt.flaechenFarben.filter(([tag]) => tags.has(tag));
          farbenWeg += alt.flaechenFarben.length - flaechenFarben.length;
          for (const m of masse) if (m.ziele.some((x) => x.objekt === alt.id && x.tag !== undefined && !tags.has(x.tag))) weg.add(m.id);
          teilauswahl = teilauswahl.filter((x) => x.objekt !== alt.id || tags.has(x.tag));
        }
      }
      const { druckOben: _d, einheit: _e, ...rest } = alt;
      void _d;
      void _e;
      const neu: SatzKoerper = { ...rest, rollen: undefined, handle: t.handle, erzeuger, flaechenFarben, ...druck, ...(!alt.gruppe && gruppe && { gruppe }) };
      neu.rollen = rollenLesen(neu);
      szene = mitObjekt(szene, neu);
    } else {
      szene = mitObjekt(szene, {
        id: ids[i],
        name: t.nummeriert === false ? t.name : nummeriert(szene, t.name),
        art: "koerper",
        handle: t.handle,
        platzierung: e.platzierung,
        sichtbar: true,
        gesperrt: false,
        druckbar: t.druckbar,
        flaechenFarben: [],
        erzeuger,
        ...druck,
        ...(gruppe && { gruppe }),
      });
    }
  }
  if (farbenWeg) hinweise.push(`${farbenWeg === 1 ? "Eine Flächenfarbe" : `${farbenWeg} Flächenfarben`} auf alten Flächen entfernt`);
  const masseWeg = weg.size - masseVorher;
  if (masseWeg) hinweise.push(`${masseWeg === 1 ? "Ein Maß" : `${masseWeg} Maße`} auf alten Flächen entfernt`);
  if (weg.size) szene = ohneObjekte(szene, weg);
  const neu = ids.filter((_, i) => !zo.liste[i].objekt);
  const auswahl = ziel
    ? { objekte: z.auswahl.objekte.filter((id) => szene.objekte.has(id)), teile: teilauswahl.filter((x) => szene.objekte.has(x.objekt)) }
    : { objekte: [...ids], teile: [] };
  return { zustand: { szene, auswahl }, geaendert: ids, neu, entfernt: [...weg], hinweise };
}

// ── Bau und Vorschau ───────────────────────────────────────────────────────────────────────────────────────

interface Bau {
  ergebnis: BauErgebnis;
  sitzung: Sitzung; // Cache-Einträge dieses Baus (Referenzzähler)
  eigene: Set<Handle>; // Handles außerhalb des Caches (Ergebnisse, Vorschau-Vereinigung)
  vorschau: Handle | null; // Behelf: alle Teile in Welt zu einem Handle vereint (§1.3 Nr. 5)
}

async function bauen(k: Kontext, wb: Werkzeugbau, def: BeliebigerErzeuger, plan: unknown): Promise<Bau> {
  const sitzung = wb.sitzung();
  const eigene = new Set<Handle>();
  const belegen = (h: Handle) => {
    k.belegen(h);
    eigene.add(h);
  };
  try {
    const ergebnis = await def.bauen(k.kern, plan, { signal: k.signal, cache: sitzung, belegen });
    if (!ergebnis.teile.length) throw new Error(`${def.name}: der Bau lieferte kein Teil`);
    const aus = new Set(ergebnis.teile.map((t) => t.handle));
    for (const h of aus) if (!wb.hat(h)) belegen(h); // auch ohne belegen gemeldete Ergebnisse gehören dem Lauf
    const zwischen = [...eigene].filter((h) => !aus.has(h) && !wb.hat(h));
    for (const h of zwischen) eigene.delete(h);
    void wb.freigeben(zwischen).catch(() => {});
    return { ergebnis, sitzung, eigene, vorschau: null };
  } catch (e) {
    sitzung.abgeben();
    void wb.freigeben([...eigene].filter((h) => !wb.hat(h))).catch(() => {});
    throw e;
  }
}

// Bau nicht mehr gebraucht (überholt, Esc): Cache-Einträge abgeben, eigene Handles nach der Eigentumsregel frei
function bauVerwerfen(wb: Werkzeugbau, b: Bau) {
  b.sitzung.abgeben();
  const weg = [...b.eigene, ...(b.vorschau !== null ? [b.vorschau] : [])].filter((h) => !wb.hat(h));
  void wb.freigeben(weg).catch(() => {});
}

// Bau übernommen: was in der Szene steht, bleibt (Cache: übernommen); der Rest (Vorschau-Vereinigung …) geht
function bauUebernommen(wb: Werkzeugbau, b: Bau, inSzene: ReadonlySet<Handle>) {
  b.sitzung.uebernehmen(inSzene);
  const weg = [...b.eigene, ...(b.vorschau !== null ? [b.vorschau] : [])].filter((h) => !inSzene.has(h) && !wb.hat(h));
  void wb.freigeben(weg).catch(() => {});
}

// Behelf bis G4: alle Teile an ihrer Platzierung zu EINEM Handle (Welt) vereinen
async function vorschauVereinen(k: Kontext, wb: Werkzeugbau, liste: readonly Zuordnung[]): Promise<Handle> {
  const kopien: Handle[] = [];
  try {
    for (const e of liste) {
      const h = (await k.kern.anfrage("einbacken", { handle: e.teil.handle, matrix: e.platzierung }, { signal: k.signal })).handle;
      k.belegen(h);
      kopien.push(h);
    }
    const r = await k.kern.anfrage("boolean", { art: "vereinen", ziel: kopien[0], werkzeuge: kopien.slice(1) }, { signal: k.signal });
    k.belegen(r.koerper);
    return r.koerper;
  } finally {
    void wb.freigeben(kopien).catch(() => {});
  }
}

// ── Der Lauf ───────────────────────────────────────────────────────────────────────────────────────────────

export interface LaufOptionen {
  bearbeite?: string; // Objekt-Id (ein Teil des Satzes)
  // Auswahl als Daten (Objekt-Ids und Flächen/Kanten als Tags – die überleben Neubauten): Grundlage der Auswahl nach
  // dem Lauf. Fehlt sie, gilt die Auswahl beim Übernehmen.
  auswahl?: Auswahl;
}

// ── Regler-Redo (W2b-2) ────────────────────────────────────────────────────────────────────────────────────────
// Blender: Parameter ändern = Zustand vor dem Befehl wiederherstellen und mit den neuen Werten neu ausführen; das
// ersetzt den letzten Verlaufsschritt. Hier: ein Lauf aus der Oberfläche merkt sich, was er übernommen hat (Stand
// danach, Name des Schritts, Teile) und seine Eingaben als Daten (Parameter, Auswahl als Tags). Bearbeitet der nächste
// Lauf aus der Oberfläche eines dieser Teile, solange der Stand noch genau dieser ist (wie in Blender bricht jeder
// andere Schritt es – auch ein Auswahl-Klick, Undo und Fern), ersetzt er den Schritt – unter dessen Namen: Nachjustieren gleich nach „Gehäuse“ bleibt „Gehäuse“, ein Undo nimmt Erzeugen und Nachjustieren zusammen
// zurück. Das Ergebnis ist dasselbe wie „vorher wiederherstellen + neu bauen“: Ids, Namen, Platzierung und die
// Merkmale der Teile bleiben, der Bau hängt nur von den Parametern ab.
export interface LetzterLauf {
  art: string;
  befehl: string;
  name: string; // Name des Verlaufsschritts
  zustand: Zustand; // der Stand direkt nach dem Schritt (Identität) …
  stand: number; // … und der Änderungszähler (app/zustand.ts stand): Undo + Redo bringt dieselbe Momentaufnahme zurück,
  //                 zählt aber weiter – wie in Blender ist das Nachjustieren danach vorbei
  vorher: Zustand; // der Stand vor dem (ersetzten) Schritt – lebt im Undo, seine Handles also auch
  ids: readonly string[]; // übernommene Teile
  parameter: Parameter; // letzte Werte
  auswahl: Auswahl; // Auswahl beim Start des Laufs (Tags)
}
let letzter: LetzterLauf | null = null;
export const letzterErzeugerLauf = (): LetzterLauf | null => letzter;
export const erzeugerLaufMerken = (lauf: LetzterLauf | null): void => { letzter = lauf; };
export const letztenErzeugerLaufVergessen = (): void => void (letzter = null); // Tests

// Darf ein Lauf, der `id` mit `def` bearbeitet, den letzten Schritt ersetzen?
export function nachjustierbar(z: Zustand, art: string, id: string | undefined): LetzterLauf | null {
  const l = letzter;
  return l !== null && id !== undefined && l.art === art && l.zustand === z && l.stand === stand.peek() && l.ids.includes(id) ? l : null;
}

interface Stand {
  p: Parameter;
  plan: unknown;
  info: InfoZeile[];
  hinweise: string[];
}

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const istAbbruch = (e: unknown, k: Kontext) => k.signal.aborted || e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen";

// Tags eines Handles (für Flächenfarben/Maße beim Übernehmen), je Lauf gemerkt
function tagsAbfrage(k: Kontext): TagsVon {
  const gemerkt = new Map<Handle, Promise<Set<Tag>>>();
  return (h) => {
    let t = gemerkt.get(h);
    if (!t) {
      t = k.kern.anfrage("info", { handle: h }, { signal: k.signal }).then((i) => new Set<Tag>([...i.flaechen.map((f) => f.tag), ...i.kanten.map((x) => x.tag)]));
      gemerkt.set(h, t);
    }
    return t;
  };
}

// Start eines Laufs: neu (Start-Parameter) oder bearbeiten (Parameter des Objekts)
function laufStart(k: Kontext, def: BeliebigerErzeuger, bearbeite?: string): { ziel: SatzAufloesung | null; p: Parameter; migriert: boolean } | { grund: string } {
  if (bearbeite === undefined) {
    return { ziel: null, p: k.quelle === "fern" && k.vorgaben !== "zuletzt" ? def.schema.parse(def.vorgaben()) : startParameter(def), migriert: false };
  }
  const szene = k.zustand().szene;
  const b = bearbeitbar(szene.objekte.get(bearbeite), def.art);
  if (!b.ok) return { grund: b.grund };
  return { ziel: satzPruefen(satzAufloesen(szene, bearbeite), def), p: b.p, migriert: b.migriert };
}

// Partner, die selbst nicht bearbeitbar sind (skaliert/gespiegelt, Merkmale, neuere Version), rechnet der Satz nicht
// mit – wie flache: sie bleiben unverändert, ihre Rolle entsteht nicht neu (§1.3 Nr. 14 gilt je Teil)
export function satzPruefen(ziel: SatzAufloesung, def: BeliebigerErzeuger): SatzAufloesung {
  const gesperrt = ziel.mitglieder.filter((m) => m !== ziel.objekt).map((m) => ({ m, b: bearbeitbar(m, def.art) })).filter((x) => !x.b.ok);
  if (!gesperrt.length) return ziel;
  const weg = new Set(gesperrt.map((x) => x.m));
  return {
    ...ziel,
    mitglieder: ziel.mitglieder.filter((m) => !weg.has(m)),
    flach: [...ziel.flach, ...weg],
    hinweise: [...ziel.hinweise, ...gesperrt.map((x) => `Partner „${x.m.name}“: ${(x.b as { grund: string }).grund} – bleibt unverändert`)],
  };
}

function verlaufsName(def: BeliebigerErzeuger, ziel: SatzAufloesung | null) {
  return ziel ? `${def.name} geändert` : def.name;
}

interface UebernehmenOptionen {
  auswahl?: Auswahl; // LaufOptionen.auswahl
  redo?: boolean; // Lauf aus der Oberfläche, der nachjustieren darf
  startAuswahl?: Auswahl; // für letzterErzeugerLauf
}

// Übernehmen: Zustand bauen, EIN Schritt (bzw. der letzte ersetzt, Regler-Redo), Bau-Handles nach Eigentum
async function uebernehmen(k: Kontext, wb: Werkzeugbau, def: BeliebigerErzeuger, st: Stand, bau: Bau, ziel: SatzAufloesung | null, o: UebernehmenOptionen = {}): Promise<Uebernahme> {
  k.daten?.({ ...bau.ergebnis.daten, parameter: oeffentlicheParameter(def.art,st.p) });
  let u: Uebernahme;
  const auswahlVon = (z: Zustand) => o.auswahl ?? z.auswahl;
  // Regler-Redo: auf dem Stand VOR dem ersetzten Schritt aufsetzen (Blender: wiederherstellen, dann neu ausführen) –
  // so bekommt ein Teil, das das erste Nachjustieren entfernt hat (Deckel aus), beim nächsten (Deckel an) Id, Name und
  // Platzierung von vorher zurück. Gab es die Teile vorher noch nicht (Nachjustieren gleich nach dem Erzeugen), baut er
  // auf dem jetzigen Stand: die eben erzeugten Ids bleiben.
  const vorigBeiStart = o.redo && ziel ? nachjustierbar(k.zustand(), def.art, ziel.objekt.id) : null;
  const zielVorher = vorigBeiStart?.vorher.szene.objekte.has(ziel!.objekt.id) ? satzPruefen(satzAufloesen(vorigBeiStart.vorher.szene, ziel!.objekt.id), def) : null;
  const bauenAuf = async (z: () => Zustand, zl: SatzAufloesung | null): Promise<Uebernahme> =>
    // G12 (W2-1): Merkmale der bearbeiteten Teile auf das neue Ergebnis rechnen (Anker im neuen Rahmen), dann übernehmen
    merkmaleUebernehmen(k, teileZuordnen(zl, bau.ergebnis.teile).liste, bau.ergebnis, (erg) => uebernahmeBauen(z(), def, st.p, erg, zl, tagsAbfrage(k)));
  const jetzt = (): Zustand => ({ szene: k.zustand().szene, auswahl: auswahlVon(k.zustand()) });
  try {
    u = zielVorher ? await bauenAuf(() => ({ szene: vorigBeiStart!.vorher.szene, auswahl: auswahlVon(k.zustand()) }), zielVorher) : await bauenAuf(jetzt, ziel);
    // Erst hier endgültig entscheiden (synchron bis zum Schritt): ein Klick während des Baus bricht es ebenfalls –
    // dann auf dem jetzigen Stand neu aufsetzen
    if (zielVorher && nachjustierbar(k.zustand(), def.art, ziel!.objekt.id) !== vorigBeiStart) u = await bauenAuf(jetzt, ziel);
  } catch (e) {
    bauVerwerfen(wb, bau);
    throw e;
  }
  let name = verlaufsName(def, ziel);
  let vorher = k.zustand(); // für letzterErzeugerLauf: der Stand vor einem neuen Schritt
  try {
    // Seit dem Check oben kein await: ist es noch derselbe letzte Lauf, passt u (auf dem Stand davor gebaut)
    const vorig = o.redo && ziel ? nachjustierbar(k.zustand(), def.art, ziel.objekt.id) : null;
    if (vorig && vorig === vorigBeiStart) {
      vorher = vorig.vorher;
      // Am Rahmen vorbei: Kontext.uebernehmen ersetzt nur Schritte des eigenen Laufs. Abbruch wie dort.
      if (k.signal.aborted) throw k.signal.reason instanceof Abbruch ? k.signal.reason : new Abbruch();
      name = vorig.name;
      zustandUebernehmen(name, u.zustand, false, { ersetzen: true });
    } else k.uebernehmen(name, u.zustand);
  } catch (e) {
    bauVerwerfen(wb, bau); // abgebrochen, bevor der Schritt stand
    throw e;
  }
  const inSzene = new Set<Handle>();
  for (const id of u.geaendert) {
    const o = u.zustand.szene.objekte.get(id);
    if (o && "handle" in o) inSzene.add(o.handle);
  }
  bauUebernommen(wb, bau, inSzene);
  letzter =
    k.quelle === "nutzer"
      ? { art: def.art, befehl: def.befehl, name, zustand: k.zustand(), stand: stand.peek(), vorher, ids: [...u.geaendert], parameter: { ...st.p }, auswahl: o.startAuswahl ?? o.auswahl ?? k.zustand().auswahl }
      : null;
  return u;
}

// Neu oder bearbeiten mit Fragen (Befehlsleiste/Panel). Ein Schritt bei Enter, nichts bei Esc.
export async function erzeugerLauf(k: Kontext, def: BeliebigerErzeuger, o: LaufOptionen = {}): Promise<void> {
  if (def.ausfuehren) return def.ausfuehren(k, { bearbeite: o.bearbeite });
  const start = laufStart(k, def, o.bearbeite);
  if ("grund" in start) {
    meldung.value = { text: start.grund, art: "info" };
    return;
  }
  const { ziel } = start;
  const startAuswahl = o.auswahl ?? k.zustand().auswahl;
  const wb = werkzeugbauFuer(k);
  let st: Stand | null = null;
  let grund: string | null = null;
  {
    const r = planen(def, start.p);
    if (r.ok) st = { p: start.p, plan: r.plan, info: [...(r.info ?? [])], hinweise: r.hinweise ?? [] };
    else grund = r.fehler;
  }
  let p = start.p;
  // Bearbeiten ohne Änderung: keine Vorschau (das Objekt steht ja da) und Enter ohne Schritt
  const wieVorher = (q: Parameter) => ziel !== null && !start.migriert && JSON.stringify(q) === JSON.stringify(start.p);
  let bauInfo: InfoZeile[] = [];
  let bauFehler: string | null = null;

  // Vorschau: je Stand ein Bau, die neueste gewinnt; überholte Baue gibt sie über bauVerwerfen frei
  const v = new Vorschau<Stand, Bau>(
    async (s) => {
      const b = await bauen(k, wb, def, s.plan);
      const liste = teileZuordnen(ziel, b.ergebnis.teile).liste;
      if (liste.length > 1 && !def.mehrteilVorschau) {
        try {
          b.vorschau = await vorschauVereinen(k, wb, liste);
        } catch (e) {
          bauVerwerfen(wb, b);
          throw e;
        }
      }
      return b;
    },
    (b) => bauVerwerfen(wb, b),
  );
  const zeigen = (b: Bau | null) => {
    if (def.mehrteilVorschau) { vorschauListe.value = []; vorschauErsetztListe.value = []; }
    if (!b) {
      vorschauKoerper.value = null;
      vorschauMatrix.value = null;
      vorschauErsetzt.value = null;
      return;
    }
    const liste = teileZuordnen(ziel, b.ergebnis.teile).liste;
    if (!liste.length) return zeigen(null);
    if (def.mehrteilVorschau) {
      vorschauKoerper.value = null; vorschauMatrix.value = null; vorschauErsetzt.value = null;
      vorschauListe.value = liste.map(e => ({ handle: e.teil.handle, matrix: e.platzierung, stil: "vorschau" }));
      vorschauErsetztListe.value = liste.flatMap(e => e.objekt ? [e.objekt.id] : []);
      return;
    }
    vorschauErsetzt.value = ziel?.objekt.id ?? null;
    vorschauMatrix.value = b.vorschau !== null ? null : liste[0].platzierung;
    vorschauKoerper.value = b.vorschau ?? liste[0].teil.handle;
  };
  v.onAenderung = (s) => {
    zeigen(s.ergebnis);
    bauInfo = s.ergebnis?.ergebnis.info ?? [];
    bauFehler = s.fehler && !s.veraltet && !k.signal.aborted ? s.fehler.message : null;
  };
  k.amEnde(() => {
    v.verwerfen();
    zeigen(null);
  });

  for (;;) {
    if (st && !wieVorher(st.p)) v.setze(st);
    else if (wieVorher(p)) {
      v.verwerfen();
      zeigen(null);
    }
    const roh: Fragen = def.fragen?.(p) ?? { felder: [] };
    const f = fragenMitWerten(roh, p);
    const info: InfoZeile[] = [...(f.info ?? []), ...(st?.info ?? []), ...bauInfo, ...(ziel?.hinweise ?? []).map((wert) => ({ wert }))];
    if (bauFehler) info.push({ name: "Vorschau", wert: bauFehler });
    const a = await k.frage({
      hinweis: f.hinweis ?? (ziel ? `${def.name} bearbeiten – Werte ändern, Enter übernimmt` : `${def.name} – Werte eingeben, Enter übernimmt`),
      punkt: false,
      felder: f.felder,
      ...(f.gruppen && { gruppen: f.gruppen }),
      fertigErlaubt: true,
      info,
      ...(grund && { abgelehnt: { grund } }),
    });
    grund = null;
    if (a.art === "fertig") {
      if (wieVorher(p)) return; // nichts geändert – kein Schritt
      if (!st) {
        k.ablehnen("Mit diesen Werten geht es nicht – erst ein Feld ändern");
        continue;
      }
      let bau: Bau;
      try {
        await v.untaetig();
        bau = v.passtZu(st) ? v.uebernehmen()! : await bauen(k, wb, def, st.plan);
      } catch (e) {
        if (istAbbruch(e, k)) throw e;
        k.ablehnen(`${def.name} ging nicht: ${fehlerText(e)}`);
        continue;
      }
      const u = await uebernehmen(k, wb, def, st, bau, ziel, { ...(o.auswahl && { auswahl: o.auswahl }), redo: k.quelle === "nutzer", startAuswahl });
      k.daten?.({ parameter: oeffentlicheParameter(def.art, st.p), info: st.info });
      const hinweise = [...st.hinweise, ...u.hinweise];
      if (hinweise.length) meldung.value = { text: hinweise.join(" · "), art: "info" };
      if (k.quelle === "nutzer") {
        try {
          vorgabenMerken(def.befehl, st.p); // „zuletzt benutzt“ (G16, §1.3 Nr. 7)
        } catch {
          /* ungültige Befehls-Id: dann nicht gemerkt */
        }
      }
      return;
    }
    const r = antwortAnwenden(def, roh, p, a);
    if (!r.ok) {
      k.ablehnen(r.grund);
      continue;
    }
    const neu = planen(def, r.p);
    if (!neu.ok) {
      k.ablehnen(neu.feld ? `${neu.feld}: ${neu.fehler}` : neu.fehler);
      continue;
    }
    p = r.p;
    st = { p, plan: neu.plan, info: [...(neu.info ?? [])], hinweise: neu.hinweise ?? [] };
    bauInfo = [];
    bauFehler = null;
  }
}

// ── Setzen ohne Dialog (Fern erzeuger.setzen, später „Parameter ändern“) ────────────────────────────────────

export interface SetzenAuftrag {
  id: string;
  parameter: Readonly<Parameter>;
  melden?: (b: SetzenBericht) => void;
}
export type SetzenBericht =
  | { ok: true; geaendert: string[]; info: InfoZeile[]; hinweise: string[]; unveraendert: boolean }
  | { ok: false; kuerzel: "nicht_gefunden" | "verboten" | "params" | "befehl_fehler"; text: string; feld?: string; kernCode?: string };

export class SetzenFehler extends Error {
  readonly bericht: Extract<SetzenBericht, { ok: false }>;
  constructor(b: Extract<SetzenBericht, { ok: false }>) {
    super(b.text);
    this.bericht = b;
  }
}

// Prüfen ohne Kern: Objekt, Sperren, Namen, Schema, Plan. Liefert, was der Lauf braucht – oder wirft SetzenFehler.
export function setzenPruefen(szene: Szene, id: string, parameter: Readonly<Parameter>) {
  const o = szene.objekte.get(id);
  if (!o) throw new SetzenFehler({ ok: false, kuerzel: "nicht_gefunden", text: `Objekt „${id}“ gibt es nicht` });
  const b = bearbeitbar(o);
  if (!b.ok) throw new SetzenFehler({ ok: false, kuerzel: "verboten", text: b.grund });
  const def = b.def;
  for (const name of Object.keys(parameter))
    if (!Object.hasOwn(b.p, name)) throw new SetzenFehler({ ok: false, kuerzel: "params", text: `„${name}“ ist kein Parameter von ${def.name} (${Object.keys(b.p).join(", ")})`, feld: name });
  const r = def.schema.safeParse(kopplungAnwenden(def, b.p, parameter));
  if (!r.success) {
    const f = schemaFehler(r.error.issues);
    throw new SetzenFehler({ ok: false, kuerzel: "params", text: f.grund, ...(f.feld && { feld: f.feld }) });
  }
  const plan = planen(def, r.data);
  if (!plan.ok) throw new SetzenFehler({ ok: false, kuerzel: "befehl_fehler", text: plan.fehler, ...(plan.feld && { feld: plan.feld }) });
  const unveraendert = !b.migriert && JSON.stringify(r.data) === JSON.stringify(b.p) && JSON.stringify(b.p) === JSON.stringify(b.erzeuger.parameter);
  return { def, objekt: o, p: r.data, plan, unveraendert };
}

// Im Befehlsrahmen: neu rechnen und als EIN Schritt übernehmen (ohne Fragen)
async function setzenLauf(k: Kontext, auftrag: SetzenAuftrag): Promise<void> {
  const melden = (b: SetzenBericht) => {
    try {
      auftrag.melden?.(b);
    } catch {
      /* Beobachter */
    }
  };
  let v: ReturnType<typeof setzenPruefen>;
  try {
    v = setzenPruefen(k.zustand().szene, auftrag.id, auftrag.parameter);
  } catch (e) {
    if (e instanceof SetzenFehler) melden(e.bericht);
    throw e;
  }
  if (v.def.ausfuehren) {
    if (v.unveraendert) return melden({ ok: true, geaendert: [], info: [], hinweise: ["Parameter unverändert – nichts neu gerechnet"], unveraendert: true });
    const vorher = k.zustand().szene.objekte;
    // Lehnt der Befehl ab (k.ablehnen, z. B. Magnetpaar ohne Gegenstück), ist das eine saubere Absage mit Grund – kein
    // Fehler des Laufs: der Fern-Aufruf bekommt befehl_fehler mit dem Grund, die Szene bleibt, keine Fehlermeldung.
    const absage: { grund: string | null } = { grund: null };
    const kx: Kontext = { ...k, ablehnen: (grund) => ((absage.grund = grund), k.ablehnen(grund)) };
    try {
      await v.def.ausfuehren(kx, { bearbeite: auftrag.id, setzen: v.p });
      const geaendert = [...k.zustand().szene.objekte].filter(([id, o]) => vorher.get(id) !== o).map(([id]) => id);
      if (!geaendert.length && absage.grund !== null) return melden({ ok: false, kuerzel: "befehl_fehler", text: absage.grund });
      if (!geaendert.length) throw new SetzenFehler({ ok: false, kuerzel: "befehl_fehler", text: "Parameter konnten nicht übernommen werden" });
      return melden({ ok: true, geaendert, info: [], hinweise: [], unveraendert: false });
    } catch (e) {
      if (!istAbbruch(e, k)) melden(e instanceof SetzenFehler ? e.bericht : { ok: false, kuerzel: "befehl_fehler", text: fehlerText(e) });
      throw e;
    }
  }
  const ziel = satzPruefen(satzAufloesen(k.zustand().szene, auftrag.id), v.def);
  if (v.unveraendert) return melden({ ok: true, geaendert: [], info: [...(v.plan.info ?? [])], hinweise: ["Parameter unverändert – nichts neu gerechnet"], unveraendert: true });
  const wb = werkzeugbauFuer(k);
  let b: Bau;
  try {
    b = await bauen(k, wb, v.def, v.plan.plan);
  } catch (e) {
    if (!istAbbruch(e, k)) melden({ ok: false, kuerzel: "befehl_fehler", text: `${v.def.name} ging nicht: ${fehlerText(e)}`, ...(typeof (e as { code?: unknown })?.code === "string" && { kernCode: (e as { code: string }).code }) });
    throw e;
  }
  const st: Stand = { p: v.p, plan: v.plan.plan, info: [...(v.plan.info ?? [])], hinweise: v.plan.hinweise ?? [] };
  const u = await uebernehmen(k, wb, v.def, st, b, ziel);
  melden({ ok: true, geaendert: u.geaendert, info: [...st.info, ...b.ergebnis.info], hinweise: [...st.hinweise, ...u.hinweise], unveraendert: false });
}

// ── Befehle ────────────────────────────────────────────────────────────────────────────────────────────────

// Was ein Starter mitgeben kann (starten(def.befehl, { parameter }))
export interface ErzeugerStart {
  bearbeite?: string;
  setzen?: SetzenAuftrag;
  auswahl?: Auswahl; // Auswahl als Tags (LaufOptionen.auswahl); ersetzt beim Einstieg (a) die aktuelle
}

const istStart = (x: unknown): x is ErzeugerStart => typeof x === "object" && x !== null;

// Ausführung für den Befehl eines Erzeugers (ausfuehrungSetzen(def.befehl, erzeugerAusfuehrung(def)))
export function erzeugerAusfuehrung(def: BeliebigerErzeuger) {
  return async (k: Kontext): Promise<void> => {
    const par = istStart(k.parameter) ? k.parameter : undefined;
    if (par?.setzen) return setzenLauf(k, par.setzen);
    let bearbeite = par?.bearbeite;
    if (bearbeite === undefined && (!par || (par.auswahl && par.setzen === undefined))) {
      // Einstieg (a): genau ein Objekt dieser Art ausgewählt → bearbeiten
      const z = k.zustand();
      const ids = (par?.auswahl ?? z.auswahl).objekte;
      const o = ids.length === 1 ? z.szene.objekte.get(ids[0]) : undefined;
      if (o?.art === "koerper" && o.erzeuger?.art === def.art) bearbeite = o.id;
    }
    return erzeugerLauf(k, def, { bearbeite, ...(par?.auswahl && { auswahl: par.auswahl }) });
  };
}

// Mehrere gewählte Objekte zählen als eines, wenn sie alle zum selben Satz gehören (z. B. das Bajonett- oder
// Scharnier-Paar direkt nach dem Erzeugen): bearbeitet wird dann der Satz über das zuerst gewählte Teil
function satzVonAuswahl(z: ReturnType<Kontext["zustand"]>): string | undefined {
  const ids = z.auswahl.objekte;
  const saetze = ids.map((id) => {
    const o = z.szene.objekte.get(id);
    return o?.art === "koerper" ? o.erzeuger?.satz?.id : undefined;
  });
  return ids.length > 1 && saetze[0] !== undefined && saetze.every((s) => s === saetze[0]) ? ids[0] : undefined;
}

// „Erzeuger bearbeiten“ (Umschalt+E): das eine ausgewählte Objekt mit Erzeuger (oder ein ganz gewählter Satz, oder
// k.parameter {id}) – verteilt nach erzeuger.art an dessen Definition
export async function erzeugerBearbeitenAusfuehrung(k: Kontext): Promise<void> {
  const par = k.parameter as { id?: unknown } | undefined;
  const z = k.zustand();
  const id = typeof par?.id === "string" ? par.id : z.auswahl.objekte.length === 1 ? z.auswahl.objekte[0] : satzVonAuswahl(z);
  if (id === undefined) {
    meldung.value = { text: "Erzeuger bearbeiten: genau ein Objekt mit Erzeuger auswählen", art: "info" };
    return;
  }
  const b = bearbeitbar(z.szene.objekte.get(id));
  if (!b.ok) {
    meldung.value = { text: b.grund, art: "info" };
    return;
  }
  return erzeugerLauf(k, b.def, { bearbeite: id });
}

// „Erzeuger bearbeiten“ einhängen (nach katalogAnmelden; der Katalog-Eintrag „erzeuger.bearbeiten“ und die Taste
// Umschalt+E kommen vom Integrator). Per Fern geht es über erzeuger.setzen – ohne Dialog.
export function erzeugerBearbeitenAnmelden(): void {
  ausfuehrungSetzen("erzeuger.bearbeiten", erzeugerBearbeitenAusfuehrung);
  skriptSetzen("erzeuger.bearbeiten", {
    fern: false,
    stattdessen: "erzeuger.setzen",
    ablauf: ["Parameter eines Erzeuger-Teils ändern: erzeuger.setzen {id, parameter} – Namen wie in szene.lesen (objekte[].erzeuger.parameter)"],
    beispiele: [],
  });
}

// ── Fern: erzeuger.setzen ──────────────────────────────────────────────────────────────────────────────────

const fernFehler = (b: Extract<SetzenBericht, { ok: false }>, mehr: Record<string, unknown> = {}) => {
  if (b.kuerzel === "params") return new FernFehler("params", b.text, { probleme: [{ pfad: b.feld ? `parameter.${b.feld}` : "parameter", text: b.text }] });
  if (b.kuerzel === "nicht_gefunden") return new FernFehler("nicht_gefunden", b.text, { was: "objekt", ...mehr });
  if (b.kuerzel === "verboten") return new FernFehler("verboten", b.text, {});
  return new FernFehler("befehl_fehler", b.text, { text: b.text, stand: stand.peek(), ...(b.feld && { feld: b.feld }), ...(b.kernCode && { kernCode: b.kernCode }) });
};

// Ein Verlaufsschritt; Ids, Namen, Platzierung bleiben, Satz-Partner rechnen mit. Louis hat Vorrang (belegt).
// Rezept-Teile (F12 F4) rechnet nicht der Erzeuger-Ablauf, sondern das erneute Abspielen ihres Rezepts – eingehängt von
// fern/methoden-rezept.ts (kein Import hierher zurück: der Stapel importiert diese Datei)
export const rezeptSetzen: { f: ((p: Params<"erzeuger.setzen">, kx: FernKontext) => Promise<ErzeugerSetzenBild>) | null } = { f: null };

export async function erzeugerSetzenFern(p: Params<"erzeuger.setzen">, kx: FernKontext): Promise<ErzeugerSetzenBild> {
  const vorab = zustand.peek().szene.objekte.get(p.id);
  if (vorab?.art === "koerper" && vorab.erzeuger?.art === "rezept" && rezeptSetzen.f) return rezeptSetzen.f(p, kx);
  standPruefen(p.erwarteterStand);
  befehlFrei("erzeuger.setzen");
  // F12 E2: Louis sieht, welches Teil Claude ändert
  if (kx.live) await kx.live.vorspiel(await planBauen({ befehl: "erzeuger.setzen", name: "Erzeuger ändern", parameter: p.parameter, auswahl: { objekte: [p.id], teile: [] }, ohneWerkzeug: true }));
  await kernNoetig(kx);
  const o = zustand.peek().szene.objekte.get(p.id);
  const art = o && "erzeuger" in o ? o.erzeuger?.art : undefined;
  const parameter = art ? erzeugerParameter(art, p.parameter) : {};
  const pruefen = () => {
    try {
      if (o?.art === "koerper" && o.erzeuger && !p.trotzdem) {
        const flach = satzAufloesen(zustand.peek().szene, p.id).flach;
        if (flach.length) throw new FernFehler("verboten", `${flach.map((o) => o.name).join(", ")} ist flach – trotzdem: true ändert nur die übrigen Teile`);
      }
      return setzenPruefen(zustand.peek().szene, p.id, parameter);
    } catch (e) {
      if (e instanceof SetzenFehler) throw fernFehler(e.bericht, { id: p.id });
      throw e;
    }
  };
  const v = pruefen();
  const b = befehl(v.def.befehl);
  if (!b?.ausfuehren) throw new FernFehler("nicht_gebaut", `Der Befehl „${v.def.befehl}“ von ${v.def.name} ist in dieser Oberfläche nicht eingerichtet`, { id: v.def.befehl });
  // Während des Wartens auf den Kern kann sich etwas geändert haben – ab hier synchron bis zum Start
  standPruefen(p.erwarteterStand);
  befehlFrei("erzeuger.setzen");
  pruefen();
  if (kx.signal.aborted) throw kx.signal.reason instanceof Abbruch ? kx.signal.reason : new Abbruch("client");
  let bericht: SetzenBericht | null = null;
  const ende: Promise<LaufErgebnis> = starten(v.def.befehl, { quelle: "fern", parameter: { setzen: { id: p.id, parameter: { ...parameter }, melden: (x) => (bericht = x) } } satisfies ErzeugerStart });
  const ab = () => {
    // Der Client gibt auf (Frist, Verbindung): den Lauf beenden – vor dem Übernehmen bleibt nichts zurück
    if (!bericht) abbrechen("fern");
  };
  kx.signal.addEventListener("abort", ab, { once: true });
  let r: LaufErgebnis;
  try {
    r = await ende;
  } finally {
    kx.signal.removeEventListener("abort", ab);
  }
  const fertig = bericht as SetzenBericht | null;
  if (r.status === "abgebrochen") throw new Abbruch(r.grund ?? "nutzer");
  if (fertig && !fertig.ok) throw fernFehler(fertig, { id: p.id });
  if (r.status !== "fertig" || !fertig) throw new FernFehler("befehl_fehler", r.meldung ?? `${v.def.name}: nicht neu gerechnet (${r.status})`, { text: r.meldung ?? r.status, stand: stand.peek(), ...(r.code && { kernCode: r.code }) });
  const szene = zustand.peek().szene;
  return {
    id: p.id,
    ...(r.daten && { daten:r.daten }),
    geaendert: fertig.geaendert,
    objekte: fertig.geaendert.flatMap((id) => {
      const o = szene.objekte.get(id);
      return o ? [objektBild(o)] : [];
    }),
    info: fertig.info.map((z) => ({ ...(z.name !== undefined && { name: z.name }), wert: z.wert })),
    hinweise: fertig.hinweise,
    stand: stand.peek(),
  };
}

let angemeldet = false;
// Einmal in fernsteuerungStarten (app/fernsteuerung.ts), nach methodenSzeneAnmelden
export function erzeugerMethodenAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("erzeuger.setzen", (p, kx) => erzeugerSetzenFern(p, kx));
}

