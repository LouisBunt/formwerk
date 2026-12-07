import { rollenLesen } from "../szene/rollen.ts";
import { oeffentlicheParameter } from "../fern/kurzform.ts";
// Gemeinsamer Ablauf der Erzeuger.
//
// erzeugerLauf(k, def, {bearbeite?}) – neu oder bearbeiten im Befehlsrahmen:
// - Vorbelegung: neu = Vorgaben (Startwerte), darüber „zuletzt benutzt“ (vorgabenLesen); bearbeiten = Parameter
//   des Objekts (migriert).
// - Fragen: Felder und Gruppen tragen den Parameternamen als Id und zeigen den aktuellen Wert (Enter
//   unverändert = fertig, die Gleichheitsregel macht der Rahmen). Eine Antwort, die Schema oder Plan nicht nehmen,
//   lehnt der Befehl ab (k.ablehnen) – der letzte gültige Stand bleibt.
// - Plan (rein) und Bau (Kern) mit Vorschau „neueste gewinnt“ (befehle/vorschau.ts): der Kern rechnet nur nach einer
//   Antwort, nie bei Mausbewegung. Mehrere Teile zeigt die Vorschau ohne Vorschau-Liste als
//   EIN vereintes Handle (Behelf). Überholte Vorschauen gibt der Lauf sofort frei – nach der Eigentumsregel.
// - Übernehmen als EIN Verlaufsschritt: IDs, Namen, Platzierung, Gruppe und Farben der vorhandenen Teile bleiben;
//   Flächenfarben, Maße und Teilauswahl auf Tags, die es nicht mehr gibt, fallen mit Hinweis weg. Satz/Paar/Serie:
//   satz {id, rolle, partner} + Szenengruppe; flache, gelöschte, mehrdeutige und gesperrte (skalierte …) Partner
//   bleiben unangetastet und im Satz genannt, ihre Rolle entsteht nicht neu (satz.ts, satzPruefen).
//   Bezugsflächen, starre Druckeinheiten und druckOben. Seit 0.8.6 ohne Profil-Schnappschuss.
// erzeugerAusfuehrung(def): die Ausführung für den Befehl eines Erzeugers – mit genau einem Objekt seiner Art in der
// Auswahl bearbeitet er es (Bearbeiten-Einstieg a), k.parameter {bearbeite} bzw. {setzen} von außen.
// erzeugerBearbeitenAusfuehrung: „Erzeuger bearbeiten“ (Umschalt+E) verteilt nach erzeuger.art (Einstieg b).
// erzeugerMethodenAnmelden: Fern-Methode erzeuger.setzen – Parameter setzen und ohne Dialog neu rechnen.
// Regler-Redo (wie Blenders „Adjust Last Operation“): „Parameter ändern“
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
import { type Auswahl, mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { invers, matMal } from "../werkzeuge/mathe.ts";
import { merkmaleUebernehmen } from "../werkzeuge/merkmale.ts";
import { type Sitzung, Werkzeugbau, werkzeugbauFuer } from "../werkzeuge/werkzeugbau.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { bearbeitbar } from "./registry.ts";
import { type SatzAufloesung, satzAufloesen, satzFelder, type SatzKoerper } from "./satz.ts";
import type { BauErgebnis, BeliebigerErzeuger, Fragen, Parameter, PlanErgebnis, TeilErgebnis } from "./typen.ts";
import { tr } from "../sprache/sprache.ts";

// ── Parameter ──────────────────────────────────────────────────────────────────────────────────────────────

const schemaFehler = (issues: readonly { path: readonly PropertyKey[]; message: string }[]) => {
  const i = issues[0];
  return { grund: `${i?.path.length ? `${String(i.path[0])}: ` : ""}${i?.message ?? tr("ungültig")}`, feld: i?.path.length ? String(i.path[0]) : undefined };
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

// Gleiche Werte – unabhängig von der Reihenfolge der Schlüssel (ein Projekt aus der Zeit vor einem Umzug in ein
// Plugin speichert sie in der alten Reihenfolge; „unverändert“ wurde für alte Gridfinity-Teile nie erkannt)
export function gleicheWerte(a: Readonly<Parameter>, b: Readonly<Parameter>): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

// Plan rechnen (rein); eine Ausnahme im Plan wird zur Ablehnung. Asynchron, seit Plugins in ihrer Zelle planen.
// Mit normalisieren plant er die angeglichenen Werte und nennt sie in `werte` – jeder Aufrufer, der
// die Parameter behält (Dialog, Start, setzen), arbeitet mit ihnen weiter. Ändert das Angleichen nichts, bleibt es
// dasselbe Objekt (die Stufen-Hülle erkennt Wertesätze am Objekt).
export async function planen(def: BeliebigerErzeuger, p: Parameter): Promise<PlanErgebnis<unknown>> {
  try {
    const q = def.normalisieren ? await def.normalisieren(p) : p;
    const r = await def.plan(q);
    return r.ok && q !== p ? { ...r, werte: q } : r;
  } catch (e) {
    // Eine Absage aus normalisieren (fw.fehler mit Feld) markiert ihr Feld wie eine Absage des Plans
    const feld = (e as { feld?: unknown } | null)?.feld;
    return { ok: false, fehler: e instanceof Error ? e.message : String(e), ...(typeof feld === "string" && Object.hasOwn(p, feld) && { feld }) };
  }
}

// Felder zeigen den aktuellen Wert ihres Parameters (und ggf. die gebundene Formel), Gruppen die gewählte Option
export function fragenMitWerten(f: Fragen, p: Parameter, formeln?: Readonly<Record<string, string>>): Fragen {
  const felder = f.felder.map((x) => {
    const id = feldId(x);
    if (!Object.hasOwn(p, id)) return x;
    const v = p[id];
    const formel = formeln?.[id];
    if (typeof v === "number") return { ...x, wert: v, ...(formel && { formel }) };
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
    if (!Object.hasOwn(p, id)) return tr`„${id}“ ist kein Parameter von ${def.name}`;
    const alt = p[id];
    neu[id] = typeof alt === "boolean" && typeof v === "string" ? v === "an" || v === "true" || v === "ja" : typeof alt === "number" && typeof v === "string" ? Number(v.replace(",", ".")) : v;
    return null;
  };
  let grund: string | null = null;
  switch (a.art) {
    case "werte": {
      const felder = leistenZahlen(f);
      a.werte.forEach((w, i) => (grund ??= felder[i] ? setzen(feldId(felder[i]), w) : tr`Nur ${felder.length} Zahlenfelder`));
      break;
    }
    case "feld":
      grund = setzen(a.feld, a.wert);
      break;
    case "text": {
      const t = leistenText(f);
      grund = t ? setzen(feldId(t), a.text) : tr("Kein Textfeld");
      break;
    }
    case "wahl":
      grund = a.gruppe && f.gruppen?.some((g) => g.id === a.gruppe) ? setzen(a.gruppe, a.wert) : tr`Option „${a.wert}“ gibt es hier nicht`;
      break;
    default:
      grund = tr`${def.name} nimmt keine Punkte oder Achsen – Maße in die Felder tippen`;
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
// außer wenn Partner verloren sind (gelöscht/flach/mehrdeutig): dann wäre nicht zu unterscheiden, ob der Nutzer das
// Teil gelöscht hat, und es entsteht nicht neu. Vorhandene Teile ohne Rolle im Bau entfallen.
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
      hinweise.push(tr`Teil „${teil.name}“ nicht neu angelegt – ein Partner ist gelöscht, flach oder mehrdeutig`);
      continue;
    }
    const platzierung = bezug ? matMal(bezug.platzierung, matMal(invers(bezug.teil.anordnung), teil.anordnung)) : teil.anordnung;
    liste.push({ teil, platzierung });
  }
  const entfallen = ziel.mitglieder.filter((m) => !genutzt.has(m.id));
  for (const m of entfallen) hinweise.push(tr`Teil „${m.name}“ entfällt`);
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
export async function uebernahmeBauen(z: Zustand, def: BeliebigerErzeuger, p: Parameter, bau: BauErgebnis, ziel: SatzAufloesung | null, tagsVon: TagsVon, formeln?: Readonly<Record<string, string>>): Promise<Uebernahme> {
  const zo = teileZuordnen(ziel, bau.teile);
  if (!zo.liste.length) throw new Error(tr`${def.name}: kein Teil zum Übernehmen`);
  const hinweise = [...(ziel?.hinweise ?? []), ...zo.hinweise, ...bau.hinweise];
  const ids = zo.liste.map((e) => e.objekt?.id ?? neueId());
  // Verlorene Partner (gelöscht, flach, mehrdeutig, gesperrt) bleiben im Satz genannt: so behält ein übrig gebliebenes
  // Teil Satz-Id und Rolle, das nächste Bearbeiten ordnet es wieder richtig zu, und die verlorene Rolle entsteht auch
  // dann nicht neu (sonst würde ein Deckel ohne Boden beim zweiten Bearbeiten zum Boden)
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
  const formelEintraege = formeln && Object.keys(formeln).length > 0 ? { ...formeln } : undefined;
  for (const [i, e] of zo.liste.entries()) {
    const t = e.teil;
    const erzeuger: Erzeuger = {
      art: def.art,
      version: def.version,
      parameter: { ...p },
      ...(formelEintraege && { formeln: { ...formelEintraege } }),
      ...(def.plugin && { plugin: { ...def.plugin } }),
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
  if (farbenWeg) hinweise.push(tr`${farbenWeg === 1 ? tr("Eine Flächenfarbe") : tr`${farbenWeg} Flächenfarben`} auf alten Flächen entfernt`);
  const masseWeg = weg.size - masseVorher;
  if (masseWeg) hinweise.push(tr`${masseWeg === 1 ? tr("Ein Maß") : tr`${masseWeg} Maße`} auf alten Flächen entfernt`);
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
  vorschau: Handle | null; // Behelf: alle Teile in Welt zu einem Handle vereint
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
    if (!ergebnis.teile.length) throw new Error(tr`${def.name}: der Bau lieferte kein Teil`);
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

// Behelf ohne Vorschau-Liste: alle Teile an ihrer Platzierung zu EINEM Handle (Welt) vereinen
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

// ── Regler-Redo ────────────────────────────────────────────────────────────────────────────────────────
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
// mit – wie flache: sie bleiben unverändert, ihre Rolle entsteht nicht neu (die Regel „flach bleibt flach“ gilt je Teil)
export function satzPruefen(ziel: SatzAufloesung, def: BeliebigerErzeuger): SatzAufloesung {
  const gesperrt = ziel.mitglieder.filter((m) => m !== ziel.objekt).map((m) => ({ m, b: bearbeitbar(m, def.art) })).filter((x) => !x.b.ok);
  if (!gesperrt.length) return ziel;
  const weg = new Set(gesperrt.map((x) => x.m));
  return {
    ...ziel,
    mitglieder: ziel.mitglieder.filter((m) => !weg.has(m)),
    flach: [...ziel.flach, ...weg],
    hinweise: [...ziel.hinweise, ...gesperrt.map((x) => tr`Partner „${x.m.name}“: ${(x.b as { grund: string }).grund} – bleibt unverändert`)],
  };
}

function verlaufsName(def: BeliebigerErzeuger, ziel: SatzAufloesung | null) {
  return ziel ? tr`${def.name} geändert` : def.name;
}

interface UebernehmenOptionen {
  auswahl?: Auswahl; // LaufOptionen.auswahl
  redo?: boolean; // Lauf aus der Oberfläche, der nachjustieren darf
  startAuswahl?: Auswahl; // für letzterErzeugerLauf
  formeln?: Readonly<Record<string, string>>;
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
    // Merkmale der bearbeiteten Teile auf das neue Ergebnis rechnen (Anker im neuen Rahmen), dann übernehmen
    merkmaleUebernehmen(k, teileZuordnen(zl, bau.ergebnis.teile).liste, bau.ergebnis, (erg) => uebernahmeBauen(z(), def, st.p, erg, zl, tagsAbfrage(k), o.formeln));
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

// Autorenschleife: ein Plugin hat neuen Code bekommen (gleiche Erzeuger) – laufende Läufe seiner
// Erzeuger planen mit ihren aktuellen Werten neu und bauen die Vorschau neu, ohne dass der Befehl endet
const neuGeladenHaken = new Set<(pluginId: string) => void>();
export function pluginNeuGeladen(pluginId: string): void {
  for (const h of [...neuGeladenHaken]) h(pluginId);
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
  let p = start.p;
  const startFormeln: Readonly<Record<string, string>> = ziel?.objekt.erzeuger?.formeln ? { ...ziel.objekt.erzeuger.formeln } : {};
  let formeln: Record<string, string> = { ...startFormeln };
  {
    const r = await planen(def, start.p);
    if (r.ok) {
      p = r.werte ?? start.p; // angeglichen (normalisieren): z. B. Fern-Werte mit neuer Vorlage
      st = { p, plan: r.plan, info: [...(r.info ?? [])], hinweise: r.hinweise ?? [] };
    } else grund = r.fehler;
  }
  // Bearbeiten ohne Änderung: keine Vorschau (das Objekt steht ja da) und Enter ohne Schritt
  const gleicheFormeln = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>) => {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((key) => b[key] === a[key]);
  };
  const wieVorher = (q: Parameter) => ziel !== null && !start.migriert && gleicheWerte(q, start.p) && gleicheFormeln(formeln, startFormeln);
  let bauInfo: InfoZeile[] = [];
  let bauFehler: string | null = null;
  let fertigLaeuft = false; // Enter baut und übernimmt gerade – kein Neuplanen nach einem Code-Tausch dazwischen
  let nachholen: ((id: string) => void) | null = null; // ein währenddessen unterdrücktes Neuplanen
  // Neuplanen nach einem Code-Tausch, das noch unterwegs ist: Enter wartet darauf (unten) – was der alte Code geplant
  // und gezeigt hat, wird nach dem Tausch nicht mehr übernommen
  const neuplaene = new Set<Promise<void>>();
  let neuplanNr = 0; // nur das jüngste Neuplanen zählt – auch sein Scheitern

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
  if (def.plugin) {
    const pluginId = def.plugin.id;
    let vorbei = false; // Befehl zu Ende – auch ohne Abbruch (Enter): ein später Plan baut keine Vorschau mehr
    const haken = (id: string) => {
      if (id !== pluginId || vorbei || k.signal.aborted) return;
      if (fertigLaeuft) return void (nachholen = haken); // nach einem gescheiterten Enter nachgeholt
      const stand = p;
      const nr = ++neuplanNr;
      const lauf: Promise<void> = planen(def, stand).then(
        (neu) => {
          neuplaene.delete(lauf);
          // Überholt: ein späterer Code-Tausch plant denselben Stand schon neu (der Ruf des ersten wurde abgebrochen und
          // scheitert verspätet – er dürfte den gültigen neueren Stand nicht löschen)
          if (nr !== neuplanNr) return;
          if (vorbei || fertigLaeuft || p !== stand || k.signal.aborted) return; // inzwischen anders eingegeben, Enter gedrückt oder beendet: das zählt
          if (!neu.ok) {
            // Der neue Code lehnt diese Werte ab: die Vorschau des alten Codes gilt nicht mehr – Enter übernimmt sie
            // nicht, die offene Frage nennt den Grund gleich
            st = null;
            v.verwerfen();
            zeigen(null);
            k.ablehnen(neu.feld ? `${neu.feld}: ${neu.fehler}` : neu.fehler);
            return;
          }
          p = neu.werte ?? stand; // der neue Code gleicht womöglich anders an
          st = { p, plan: neu.plan, info: [...(neu.info ?? [])], hinweise: neu.hinweise ?? [] };
          bauInfo = [];
          bauFehler = null;
          if (!wieVorher(p)) v.setze(st);
        },
        () => void neuplaene.delete(lauf),
      );
      neuplaene.add(lauf);
    };
    neuGeladenHaken.add(haken);
    k.amEnde(() => {
      vorbei = true;
      neuGeladenHaken.delete(haken);
    });
  }

  for (;;) {
    if (st && !wieVorher(st.p)) v.setze(st);
    else if (wieVorher(p)) {
      v.verwerfen();
      zeigen(null);
    }
    const roh: Fragen = def.fragen?.(p) ?? { felder: [] };
    const f = fragenMitWerten(roh, p, formeln);
    const info: InfoZeile[] = [...(f.info ?? []), ...(st?.info ?? []), ...bauInfo, ...(ziel?.hinweise ?? []).map((wert) => ({ wert }))];
    if (bauFehler) info.push({ name: tr("Vorschau"), wert: bauFehler });
    const a = await k.frage({
      hinweis: f.hinweis ?? (ziel ? tr`${def.name} bearbeiten – Werte ändern, Enter übernimmt` : tr`${def.name} – Werte eingeben, Enter übernimmt`),
      punkt: false,
      felder: f.felder,
      ...(f.gruppen && { gruppen: f.gruppen }),
      fertigErlaubt: true,
      info,
      ...(grund && { abgelehnt: { grund } }),
    });
    grund = null;
    if (a.art === "fertig") {
      // Ein Code-Tausch plant gerade neu: erst sein Ergebnis. Ersetzt es den Stand, hat der Nutzer das Neue noch nicht
      // gesehen – Enter übernimmt weder den Stand des alten Codes noch ungesehen den neuen
      if (neuplaene.size) {
        const vorher = st;
        // Esc beendet das Warten sofort (das Neuplanen selbst läuft bis zur Antwort oder Frist des Plugins)
        let los = () => {};
        const abbruch = new Promise<void>((r) => (los = r));
        k.signal.addEventListener("abort", los, { once: true });
        try {
          while (neuplaene.size && !k.signal.aborted) await Promise.race([Promise.all([...neuplaene]), abbruch]);
        } finally {
          k.signal.removeEventListener("abort", los);
        }
        if (k.signal.aborted) continue; // die nächste Frage endet mit dem Abbruch
        if (st !== vorher) {
          if (st) k.ablehnen(tr`${def.plugin?.name ?? def.name} wurde neu geladen – die Vorschau ist neu gerechnet, Enter übernimmt`);
          continue; // ohne Stand hat das Neuplanen den Grund schon genannt
        }
      }
      if (wieVorher(p)) return; // nichts geändert – kein Schritt
      if (!st) {
        k.ablehnen(tr("Mit diesen Werten geht es nicht – erst ein Feld ändern"));
        continue;
      }
      let bau: Bau;
      fertigLaeuft = true;
      try {
        await v.untaetig();
        bau = v.passtZu(st) ? v.uebernehmen()! : await bauen(k, wb, def, st.plan);
      } catch (e) {
        fertigLaeuft = false;
        if (istAbbruch(e, k)) throw e;
        k.ablehnen(tr`${def.name} ging nicht: ${fehlerText(e)}`);
        const n = nachholen as ((id: string) => void) | null; // im Haken gesetzt – TS sieht das nicht
        nachholen = null;
        if (n && def.plugin) n(def.plugin.id);
        continue;
      }
      const u = await uebernehmen(k, wb, def, st, bau, ziel, { ...(o.auswahl && { auswahl: o.auswahl }), redo: k.quelle === "nutzer", startAuswahl, formeln });
      k.daten?.({ parameter: oeffentlicheParameter(def.art, st.p), info: st.info });
      const hinweise = [...st.hinweise, ...u.hinweise];
      if (hinweise.length) meldung.value = { text: hinweise.join(" · "), art: "info" };
      if (k.quelle === "nutzer") {
        try {
          vorgabenMerken(def.befehl, st.p); // „zuletzt benutzt“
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
    const neu = await planen(def, r.p);
    if (!neu.ok) {
      k.ablehnen(neu.feld ? `${neu.feld}: ${neu.fehler}` : neu.fehler);
      continue;
    }
    if (a.art === "feld") {
      if (a.formel) formeln = { ...formeln, [a.feld]: a.formel };
      else if (Object.hasOwn(formeln, a.feld)) {
        const kopie = { ...formeln };
        delete kopie[a.feld];
        formeln = kopie;
      }
    } else if (a.art === "werte") {
      const felder = leistenZahlen(roh);
      const kopie = { ...formeln };
      a.werte.forEach((_, i) => {
        const id = felder[i] ? feldId(felder[i]) : undefined;
        if (!id) return;
        const fm = a.formeln?.[i];
        if (fm) kopie[id] = fm;
        else delete kopie[id];
      });
      formeln = kopie;
    }
    p = neu.werte ?? r.p;
    st = { p, plan: neu.plan, info: [...(neu.info ?? [])], hinweise: neu.hinweise ?? [] };
    bauInfo = [];
    bauFehler = null;
  }
}

// Atomarer Baustein für parameter/nachrechnen.ts: baut einen Erzeuger-Körper (samt Satz und Merkmalen) auf `z` neu,
// ohne selbst k.uebernehmen aufzurufen – bei Fehler räumt verwerfen() alle Handles sauber weg.
export async function erzeugerTeilNeubauen(
  k: Kontext,
  wb: Werkzeugbau,
  z: Zustand,
  o: Extract<SzObjekt, { art: "koerper" }>,
  neuP: Parameter,
  neuFormeln: Readonly<Record<string, string>>,
): Promise<{ uebernahme: Uebernahme; verwerfen: () => void; uebernehmenHandles: (inSzene: ReadonlySet<Handle>) => void }> {
  const b = bearbeitbar(o);
  if (!b.ok) throw new Error(b.grund);
  const def = b.def;
  const ziel = satzPruefen(satzAufloesen(z.szene, o.id), def);
  const geprueft = def.schema.safeParse(neuP);
  if (!geprueft.success) throw new Error(`${o.name}: ${schemaFehler(geprueft.error.issues).grund}`);
  const plan = await planen(def, geprueft.data);
  if (!plan.ok) throw new Error(`${o.name}: ${plan.feld ? `${plan.feld}: ` : ""}${plan.fehler}`);
  const p = plan.werte ?? geprueft.data;
  const bau = await bauen(k, wb, def, plan.plan);
  try {
    const uebernahme = await merkmaleUebernehmen(k, teileZuordnen(ziel, bau.ergebnis.teile).liste, bau.ergebnis, (erg) =>
      uebernahmeBauen(z, def, p, erg, ziel, tagsAbfrage(k), neuFormeln),
    );
    return {
      uebernahme,
      verwerfen: () => bauVerwerfen(wb, bau),
      uebernehmenHandles: (inSzene) => bauUebernommen(wb, bau, inSzene),
    };
  } catch (e) {
    bauVerwerfen(wb, bau);
    throw e;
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

// Prüfen ohne Kern und ohne Warten: Objekt, Sperren, Namen, Schema. Liefert, was der Lauf braucht – oder wirft
// SetzenFehler. Der Plan kommt mit setzenPlanen dazu (er kann aus einer Plugin-Zelle kommen und dauert dann).
export function setzenPruefen(szene: Szene, id: string, parameter: Readonly<Parameter>) {
  const o = szene.objekte.get(id);
  if (!o) throw new SetzenFehler({ ok: false, kuerzel: "nicht_gefunden", text: tr`Objekt „${id}“ gibt es nicht` });
  const b = bearbeitbar(o);
  if (!b.ok) throw new SetzenFehler({ ok: false, kuerzel: "verboten", text: b.grund });
  const def = b.def;
  for (const name of Object.keys(parameter))
    if (!Object.hasOwn(b.p, name)) throw new SetzenFehler({ ok: false, kuerzel: "params", text: tr`„${name}“ ist kein Parameter von ${def.name} (${Object.keys(b.p).join(", ")})`, feld: name });
  const r = def.schema.safeParse(kopplungAnwenden(def, b.p, parameter));
  if (!r.success) {
    const f = schemaFehler(r.error.issues);
    throw new SetzenFehler({ ok: false, kuerzel: "params", text: f.grund, ...(f.feld && { feld: f.feld }) });
  }
  // Unverändert nur, wenn die Werte gleich bleiben und das Objekt sie schon so trägt (nicht migriert, gleiche Schlüssel)
  const unveraendertMit = (q: Parameter) => !b.migriert && gleicheWerte(q, b.p) && gleicheWerte(b.p, b.erzeuger.parameter);
  return { def, objekt: o, p: r.data, unveraendert: unveraendertMit(r.data), unveraendertMit };
}

// Prüfen und planen in einem: wie setzenPruefen, dazu der Plan – oder SetzenFehler mit dem Grund des Plans
export async function setzenPlanen(szene: Szene, id: string, parameter: Readonly<Parameter>) {
  const v = setzenPruefen(szene, id, parameter);
  const plan = await planen(v.def, v.p);
  if (!plan.ok) throw new SetzenFehler({ ok: false, kuerzel: "befehl_fehler", text: plan.fehler, ...(plan.feld && { feld: plan.feld }) });
  // Angeglichene Werte (normalisieren) gelten – auch für „unverändert“
  if (plan.werte) return { ...v, p: plan.werte, unveraendert: v.unveraendertMit(plan.werte), plan };
  return { ...v, plan };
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
  let v: Awaited<ReturnType<typeof setzenPlanen>>;
  try {
    v = await setzenPlanen(k.zustand().szene, auftrag.id, auftrag.parameter);
  } catch (e) {
    if (e instanceof SetzenFehler) melden(e.bericht);
    throw e;
  }
  if (v.def.ausfuehren) {
    if (v.unveraendert) return melden({ ok: true, geaendert: [], info: [], hinweise: [tr("Parameter unverändert – nichts neu gerechnet")], unveraendert: true });
    const vorher = k.zustand().szene.objekte;
    // Lehnt der Befehl ab (k.ablehnen, z. B. Magnetpaar ohne Gegenstück), ist das eine saubere Absage mit Grund – kein
    // Fehler des Laufs: der Fern-Aufruf bekommt befehl_fehler mit dem Grund, die Szene bleibt, keine Fehlermeldung.
    const absage: { grund: string | null } = { grund: null };
    const kx: Kontext = { ...k, ablehnen: (grund) => ((absage.grund = grund), k.ablehnen(grund)) };
    try {
      await v.def.ausfuehren(kx, { bearbeite: auftrag.id, setzen: v.p });
      const geaendert = [...k.zustand().szene.objekte].filter(([id, o]) => vorher.get(id) !== o).map(([id]) => id);
      if (!geaendert.length && absage.grund !== null) return melden({ ok: false, kuerzel: "befehl_fehler", text: absage.grund });
      if (!geaendert.length) throw new SetzenFehler({ ok: false, kuerzel: "befehl_fehler", text: tr("Parameter konnten nicht übernommen werden") });
      return melden({ ok: true, geaendert, info: [], hinweise: [], unveraendert: false });
    } catch (e) {
      if (!istAbbruch(e, k)) melden(e instanceof SetzenFehler ? e.bericht : { ok: false, kuerzel: "befehl_fehler", text: fehlerText(e) });
      throw e;
    }
  }
  const ziel = satzPruefen(satzAufloesen(k.zustand().szene, auftrag.id), v.def);
  if (v.unveraendert) return melden({ ok: true, geaendert: [], info: [...(v.plan.info ?? [])], hinweise: [tr("Parameter unverändert – nichts neu gerechnet")], unveraendert: true });
  const wb = werkzeugbauFuer(k);
  let b: Bau;
  try {
    b = await bauen(k, wb, v.def, v.plan.plan);
  } catch (e) {
    if (!istAbbruch(e, k)) melden({ ok: false, kuerzel: "befehl_fehler", text: tr`${v.def.name} ging nicht: ${fehlerText(e)}`, ...(typeof (e as { code?: unknown })?.code === "string" && { kernCode: (e as { code: string }).code }) });
    throw e;
  }
  const st: Stand = { p: v.p, plan: v.plan.plan, info: [...(v.plan.info ?? [])], hinweise: v.plan.hinweise ?? [] };
  // Unberührte Formelbindungen erhalten; explizit über `auftrag.parameter` gesetzte Felder lösen ihre Bindung ab
  const altFormeln = ziel.objekt.erzeuger?.formeln;
  const restFormeln = altFormeln
    ? Object.fromEntries(Object.entries(altFormeln).filter(([feld]) => !Object.hasOwn(auftrag.parameter, feld)))
    : undefined;
  const u = await uebernehmen(k, wb, v.def, st, b, ziel, { ...(restFormeln && Object.keys(restFormeln).length > 0 && { formeln: restFormeln }) });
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
    meldung.value = { text: tr("Erzeuger bearbeiten: genau ein Objekt mit Erzeuger auswählen"), art: "info" };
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
// Umschalt+E stehen in befehle/katalog.ts bzw. befehle/tasten.ts). Per Fern geht es über erzeuger.setzen – ohne Dialog.
export function erzeugerBearbeitenAnmelden(): void {
  ausfuehrungSetzen("erzeuger.bearbeiten", erzeugerBearbeitenAusfuehrung);
  skriptSetzen("erzeuger.bearbeiten", {
    fern: false,
    stattdessen: "erzeuger.setzen",
    ablauf: [tr("Parameter eines Erzeuger-Teils ändern: erzeuger.setzen {id, parameter} – Namen wie in szene.lesen (objekte[].erzeuger.parameter)")],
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

// Ein Verlaufsschritt; Ids, Namen, Platzierung bleiben, Satz-Partner rechnen mit. Der Nutzer hat Vorrang (belegt).
// Rezept-Teile rechnet nicht der Erzeuger-Ablauf, sondern das erneute Abspielen ihres Rezepts – eingehängt von
// fern/methoden-rezept.ts (kein Import hierher zurück: der Stapel importiert diese Datei)
export const rezeptSetzen: { f: ((p: Params<"erzeuger.setzen">, kx: FernKontext) => Promise<ErzeugerSetzenBild>) | null } = { f: null };

export async function erzeugerSetzenFern(p: Params<"erzeuger.setzen">, kx: FernKontext): Promise<ErzeugerSetzenBild> {
  const vorab = zustand.peek().szene.objekte.get(p.id);
  if (vorab?.art === "koerper" && vorab.erzeuger?.art === "rezept" && rezeptSetzen.f) return rezeptSetzen.f(p, kx);
  standPruefen(p.erwarteterStand);
  befehlFrei("erzeuger.setzen");
  // Der Nutzer sieht, welches Teil Claude ändert
  if (kx.live) await kx.live.vorspiel(await planBauen({ befehl: "erzeuger.setzen", name: tr("Erzeuger ändern"), parameter: p.parameter, auswahl: { objekte: [p.id], teile: [] }, ohneWerkzeug: true }));
  await kernNoetig(kx);
  const o = zustand.peek().szene.objekte.get(p.id);
  const art = o && "erzeuger" in o ? o.erzeuger?.art : undefined;
  const parameter = art ? erzeugerParameter(art, p.parameter) : {};
  const pruefen = () => {
    try {
      if (o?.art === "koerper" && o.erzeuger && !p.trotzdem) {
        const flach = satzAufloesen(zustand.peek().szene, p.id).flach;
        if (flach.length) throw new FernFehler("verboten", tr`${flach.map((o) => o.name).join(", ")} ist flach – trotzdem: true ändert nur die übrigen Teile`);
      }
      return setzenPruefen(zustand.peek().szene, p.id, parameter);
    } catch (e) {
      if (e instanceof SetzenFehler) throw fernFehler(e.bericht, { id: p.id });
      throw e;
    }
  };
  const v = pruefen();
  const b = befehl(v.def.befehl);
  if (!b?.ausfuehren) throw new FernFehler("nicht_gebaut", tr`Der Befehl „${v.def.befehl}“ von ${v.def.name} ist in dieser Oberfläche nicht eingerichtet`, { id: v.def.befehl });
  // Plan vorab: lehnt er ab, kommt der Grund als Fehler, bevor der Befehl startet (ein Plugin plant in seiner Zelle –
  // darum hier, vor dem synchronen Teil; der Lauf plant noch einmal mit dem Stand, den er dann vorfindet)
  {
    const plan = await planen(v.def, v.p);
    if (!plan.ok) throw fernFehler({ ok: false, kuerzel: "befehl_fehler", text: plan.fehler, ...(plan.feld && { feld: plan.feld }) }, { id: p.id });
  }
  // Während des Wartens auf Kern und Plan kann sich etwas geändert haben – ab hier synchron bis zum Start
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
  if (r.status !== "fertig" || !fertig) throw new FernFehler("befehl_fehler", r.meldung ?? tr`${v.def.name}: nicht neu gerechnet (${r.status})`, { text: r.meldung ?? r.status, stand: stand.peek(), ...(r.code && { kernCode: r.code }) });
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

