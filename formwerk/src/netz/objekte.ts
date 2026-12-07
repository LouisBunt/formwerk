// Netzkörper in der Szene: anlegen, Boolean (Netz ∪ Netz, Körper ↔ Netz), reparieren, an einer Ebene
// schneiden – je ein Verlaufsschritt (Rückgängig wie überall). Löschen, Duplizieren, Verschieben und Speichern
// laufen über die allgemeinen Wege (Objektart „netz“, Platzierung, projekt.ts).
//
// ── API für den Import ───────────────────────────────────────────────────────────────────────────────────────
//   netzAnlegen(name, positionen, indizes?, { platzierung?, gruppe?, auswaehlen?, schritt?, kontext?, signal? })
//     → Promise<string>  (Objekt-Id; ein Verlaufsschritt „<name> anlegen“ bzw. `schritt`)
//   - positionen: Float32Array x y z je Punkt (mm, Z oben – Achsen/Einheit vorher umrechnen),
//     indizes: Uint32Array a b c je Dreieck, Windung gegen den Uhrzeigersinn von außen. Ohne indizes: Dreieckssuppe
//     (STL), drei Punkte je Dreieck.
//   - Wird exakt verschweißt und aufgeräumt (NaN, Index, entartet, doppelt); der Bericht steht danach unter
//     netzBerichtVon(id) (Zähler für den Import-Dialog). Ist das Netz nicht geschlossen, gibt es eine Meldung mit
//     dem Reparatur-Hinweis – angelegt wird es trotzdem (die Eigenschaften nennen die offenen Kanten).
//   - Fehler (NetzFehler): „leer“, „ungueltig“, „zu-gross“ (mehr als GRENZE_DREIECKE) – dann wird nichts angelegt.
//   - Mehrere Netze in EINEM Schritt (3MF mit mehreren Objekten): netzVorbereiten() je Netz, dann netzObjekt() und
//     ein eigenes uebernehmen.
//   - kontext: aus einem Befehl heraus dessen Kontext (k.zustand/k.uebernehmen/k.signal) übergeben.

import { k, uebernehmen, zustand } from "../app/zustand.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { EINS, invers, matMal } from "../werkzeuge/mathe.ts";
import { meldung } from "../befehle/rahmen.ts";
import { hautSetzen, hautVon } from "./haut.ts";
import { netzDienst } from "./dienst.ts";
import { maengelText } from "./netz.ts";
import { type BooleanNetzArt, NetzFehler, type NetzBericht, type NetzDaten, type NetzOperand, type ReparaturBericht } from "./typen.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  offen: (name: string, maengel: string) => tr`„${name}“ ist nicht dicht: ${maengel} – „Netz reparieren“ schließt das meist`,
  keinNetz: (name: string) => tr`„${name}“ ist kein Körper und kein Netz`,
  zuWenige: tr("Mindestens zwei Körper oder Netze wählen – das erste ist das Ziel"),
  masseWeg: (masse: string, ziel: string) => tr`${masse} auf „${ziel}“ entfernt – das Ergebnis ist ein Netzkörper`,
  keinNetzGewaehlt: tr("Kein Netzkörper gewählt"),
  reparieren: (n: number) => tr`${n} Netze reparieren`,
  entartet: tr("entartete/doppelte Dreiecke entfernt"),
  nurNetze: tr("Nur Netzkörper lassen sich so schneiden"),
  schneidetNicht: tr("Die Ebene schneidet das Netz nicht"),
} as const;

export type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;
type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;

export interface SchrittKontext {
  zustand(): Zustand;
  uebernehmen(name: string, neu: Zustand): void;
  signal?: AbortSignal;
}
const global: SchrittKontext = { zustand: () => zustand.peek(), uebernehmen: (name, neu) => uebernehmen(name, neu) };

// Berichte je Netz (Identität der Netzdaten – sie sind unveränderlich): für Import-Dialog, Eigenschaften, Fern
const berichte = new WeakMap<NetzDaten, NetzBericht>();
export function netzBerichtVon(id: string, s: Szene = zustand.peek().szene): NetzBericht | null {
  const o = s.objekte.get(id);
  return o?.art === "netz" ? (berichte.get(o.netz) ?? null) : null;
}

export async function netzVorbereiten(positionen: Float32Array, indizes?: Uint32Array, o: { signal?: AbortSignal } = {}): Promise<{ netz: NetzDaten; bericht: NetzBericht }> {
  const r = await netzDienst().anfrage("anlegen", { positionen, ...(indizes && { indizes }) }, o);
  berichte.set(r.netz, r.bericht);
  return r;
}

export function netzObjekt(name: string, netz: NetzDaten, o: { platzierung?: Matrix4; gruppe?: string; id?: string } = {}): NetzObjekt {
  return {
    id: o.id ?? neueId(),
    name,
    art: "netz",
    netz,
    platzierung: o.platzierung ?? EINS,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    ...(o.gruppe !== undefined && { gruppe: o.gruppe }),
  };
}

// Text für eine Meldung, wenn ein Netz nicht geschlossen ist (sonst null)
export function maengelMeldung(name: string, b: Pick<NetzBericht, "offeneKanten" | "mehrfachKanten" | "falscheKanten" | "geschlossen" | "volumen">): string | null {
  const m = maengelText(b);
  return m ? (inGefuehrt() ? tr`„${name}“ ist nicht dicht: ${m} – Reparieren schließt das meist` : WERKSTATT_TEXTE.offen(name, m)) : null;
}

export async function netzAnlegen(
  name: string,
  positionen: Float32Array,
  indizes?: Uint32Array,
  o: { platzierung?: Matrix4; gruppe?: string; auswaehlen?: boolean; schritt?: string; kontext?: SchrittKontext; signal?: AbortSignal } = {},
): Promise<string> {
  const kx = o.kontext ?? global;
  const { netz, bericht } = await netzVorbereiten(positionen, indizes, { signal: o.signal ?? kx.signal });
  const obj = netzObjekt(name, netz, o);
  const z = kx.zustand();
  kx.uebernehmen(o.schritt ?? tr`${name} anlegen`, { szene: mitObjekt(z.szene, obj), auswahl: o.auswaehlen === false ? z.auswahl : { objekte: [obj.id], teile: [] } });
  const m = maengelMeldung(name, bericht);
  if (m) meldung.value = { text: m, art: "info" };
  return obj.id;
}

// ── Boolean ────────────────────────────────────────────────────────────────────────────────────────────────
// Haut (netz/haut.ts): das Ergebnis ist ein neues Netz aus Schnittpunkten und Teilen mehrerer Operanden – ohne Haut.
export const NETZ_BOOLEAN_NAMEN: Record<BooleanNetzArt, string> = { vereinen: tr("Vereinen"), abziehen: tr("Abziehen"), schneiden: tr("Schneiden") };

// Ergebnis ersetzt das Ziel (erstes Objekt) als Netzkörper – gleiche Id, Name, Platzierung und Druckfelder; Körper-
// eigenes (Merkmale, Erzeuger, Flächenfarben) fällt weg, das Ergebnis ist ein Netz. Die Werkzeuge verschwinden.
export function alsNetzObjekt(ziel: Teil, netz: NetzDaten): NetzObjekt {
  const { id, name, platzierung, gruppe, sichtbar, gesperrt, farbe, druckbar, druckOben, einheit, einlagen } = ziel;
  return {
    id, name, art: "netz", netz, platzierung, sichtbar, gesperrt, druckbar,
    ...(gruppe !== undefined && { gruppe }),
    ...(farbe !== undefined && { farbe }),
    ...(druckOben !== undefined && { druckOben }),
    ...(einheit !== undefined && { einheit }),
    ...(einlagen !== undefined && { einlagen }),
  };
}

function teileHolen(s: Szene, ids: readonly string[]): Teil[] {
  const teile: Teil[] = [];
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (!o) throw new NetzFehler("ungueltig", tr`Objekt ${id} gibt es nicht`, { reparierbar: false });
    if (o.art !== "koerper" && o.art !== "netz") throw new NetzFehler("ungueltig", inGefuehrt() ? tr`„${o.name}“ ist weder ein Körper noch ein STL-Teil` : WERKSTATT_TEXTE.keinNetz(o.name), { reparierbar: false });
    teile.push(o);
  }
  return teile;
}

// Rechnet den Boolean (ohne die Szene zu ändern). Körper werden tesselliert (Qualität „export“), alles in die Lage
// des Ziels gebracht. Ein Fehler nennt den Operanden beim Namen (NetzFehler.operand = Index in ids).
export async function netzBooleanRechnen(s: Szene, art: BooleanNetzArt, ids: readonly string[], o: { signal?: AbortSignal } = {}): Promise<{ netz: NetzDaten; ziel: Teil; werkzeuge: Teil[] }> {
  if (ids.length < 2) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Mindestens zwei Körper oder STL-Teile wählen – das erste ist das Ziel") : WERKSTATT_TEXTE.zuWenige, { reparierbar: false });
  const teile = teileHolen(s, ids);
  const ziel = teile[0];
  const inv = invers(ziel.platzierung);
  const operanden: NetzOperand[] = [];
  const koerper: boolean[] = [];
  for (const t of teile) {
    const netz: NetzDaten = t.art === "netz" ? t.netz : await k().anfrage("tessellieren", { handle: t.handle, qualitaet: "export" });
    operanden.push({ netz: { positionen: netz.positionen, indizes: netz.indizes }, matrix: t === ziel ? EINS : matMal(inv, t.platzierung) });
    koerper.push(t.art === "koerper");
  }
  try {
    const r = await netzDienst().anfrage("boolean", { art, operanden, koerper }, o);
    return { netz: r.netz, ziel, werkzeuge: teile.slice(1) };
  } catch (e) {
    if (e instanceof NetzFehler && e.operand !== undefined && teile[e.operand]) {
      const t = teile[e.operand];
      const text = e.message.replace(/^(?:Eingang|Teil) \d+/, `„${t.name}“`); // manifold.ts: „Eingang n“ (Werkstatt) bzw. „Teil n“ („Geführt“)
      throw new NetzFehler(e.art, text, { operand: e.operand, reparierbar: e.reparierbar && t.art === "netz" });
    }
    throw e;
  }
}

// Maße, die an einem Körper hängen, der unter gleicher Id zum Netz wird: ein Netz hat weder Flächen-Tags noch eine
// Kern-Info – Maße auf Tags ließen das Projekt nicht mehr speichern („Tag … gibt es an … nicht“), Punktmaße wären nie
// wieder messbar (massMessen kennt nur Körper). Sie fallen deshalb weg, wie bei jeder anderen Änderung, die die
// gemessenen Flächen entfernt (masseNachfuehren).
export function masseAmKoerper(s: Szene, id: string): string[] {
  if (s.objekte.get(id)?.art !== "koerper") return [];
  return [...s.objekte.values()].filter((m) => m.art === "mass" && m.ziele.some((z) => z.objekt === id)).map((m) => m.id);
}

export function netzBooleanSzene(s: Szene, r: { netz: NetzDaten; ziel: Teil; werkzeuge: Teil[] }): Szene {
  const weg = r.werkzeuge.map((w) => w.id).filter((id) => id !== r.ziel.id);
  return mitObjekt(ohneObjekte(s, [...weg, ...masseAmKoerper(s, r.ziel.id)]), alsNetzObjekt(r.ziel, r.netz));
}

export async function netzBoolean(art: BooleanNetzArt, ids: readonly string[], o: { kontext?: SchrittKontext } = {}): Promise<string> {
  const kx = o.kontext ?? global;
  const r = await netzBooleanRechnen(kx.zustand().szene, art, ids, { signal: kx.signal });
  const z = kx.zustand();
  const masse = masseAmKoerper(z.szene, r.ziel.id).length;
  const vorher = meldung.peek();
  kx.uebernehmen(NETZ_BOOLEAN_NAMEN[art], { szene: netzBooleanSzene(z.szene, r), auswahl: { objekte: [r.ziel.id], teile: [] } });
  if (masse) {
    // zusammen mit dem, was uebernehmen eben selbst gemeldet hat (Druckhilfe-Regeln)
    const regeln = meldung.peek() !== vorher ? meldung.peek() : null;
    const text = inGefuehrt() ? tr`${masse === 1 ? tr("Ein Maß") : tr`${masse} Maße`} auf „${r.ziel.name}“ entfernt – das Ergebnis ist ein STL-Teil` : WERKSTATT_TEXTE.masseWeg(masse === 1 ? tr("Ein Maß") : tr`${masse} Maße`, r.ziel.name);
    // Stufe und Ort einer Warnung bleiben, nur der Text kommt dazu
    meldung.value = regeln ? { ...regeln, text: `${text} · ${regeln.text}` } : { text, art: "info" };
  }
  return r.ziel.id;
}

// ── Reparieren ─────────────────────────────────────────────────────────────────────────────────────────────
// Haut (netz/haut.ts): Punkte werden verschweißt, entfernt, verschoben und neu angelegt (Lochdeckel) – das Ergebnis sind
// neue Netzdaten ohne Haut, statt Gewichte auf falsche Punkte zu legen.
export async function netzReparieren(ids: readonly string[], o: { kontext?: SchrittKontext } = {}): Promise<Map<string, ReparaturBericht>> {
  const kx = o.kontext ?? global;
  const netze = ids.map((id) => kx.zustand().szene.objekte.get(id)).filter((x): x is NetzObjekt => x?.art === "netz");
  if (!netze.length) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Kein STL-Teil gewählt") : WERKSTATT_TEXTE.keinNetzGewaehlt, { reparierbar: false });
  const aus = new Map<string, ReparaturBericht>();
  const neu = new Map<string, NetzDaten>();
  for (const n of netze) {
    const r = await netzDienst().anfrage("reparieren", { netz: n.netz }, { signal: kx.signal });
    berichte.set(r.netz, { ...r.bericht.nachher, aufbereitung: r.bericht.schritte.aufbereitung });
    // Haut: bleiben die Punkte gleich (nur Dreiecke umgedreht/entfernt), passt sie weiter; sonst fällt sie weg (gemeldet)
    const h = hautVon(n.netz);
    let hautWeg = false;
    if (h) {
      if (gleichePunkte(n.netz.positionen, r.netz.positionen)) hautSetzen(r.netz, h);
      else hautWeg = true;
    }
    aus.set(n.id, hautWeg ? { ...r.bericht, hautEntfernt: true } : r.bericht);
    neu.set(n.id, r.netz);
  }
  const z = kx.zustand();
  let s = z.szene;
  for (const [id, netz] of neu) {
    const x = s.objekte.get(id);
    if (x?.art === "netz") s = mitObjekt(s, { ...x, netz });
  }
  kx.uebernehmen(netze.length === 1 ? tr`${netze[0].name} reparieren` : inGefuehrt() ? tr`${netze.length} STL-Teile reparieren` : WERKSTATT_TEXTE.reparieren(netze.length), { szene: s, auswahl: z.auswahl });
  return aus;
}

function gleichePunkte(a: Float32Array, b: Float32Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** Hinweis, wenn eine Netz-Operation Skelett und Hautgewichte weglässt (netz/haut.ts) – Rückgängig holt sie zurück. */
export const HAUT_WEG_TEXT = tr("Skelett und Hautgewichte sind weg, weil sich die Punkte geändert haben – „An Gliederpuppe anpassen“ also vorher; Rückgängig holt sie zurück");

// Kurzbericht einer Reparatur für die Meldung
export function reparaturText(name: string, b: ReparaturBericht): string {
  const s = b.schritte, teile: string[] = [];
  const z = (n: number, t: string) => n && teile.push(`${n.toLocaleString(gebiet())} ${t}`);
  z(s.aufbereitung.degeneriert + s.aufbereitung.doppelt, inGefuehrt() ? tr("defekte oder doppelte Dreiecke entfernt") : WERKSTATT_TEXTE.entartet);
  z(s.innenflaechen, tr("Innenflächen entfernt"));
  z(s.nahGeschweisst, tr("Punkte verschweißt"));
  z(s.flach, tr("flache Dreiecke aufgelöst"));
  z(s.loecher, s.loecher === 1 ? tr("Loch geschlossen") : tr("Löcher geschlossen"));
  z(s.umgedreht, tr("Dreiecke umgedreht"));
  z(s.teileGewendet, tr("Teile gewendet"));
  z(s.aufgetrennt, s.aufgetrennt === 1 ? tr("Kante mit mehr als zwei Flächen aufgetrennt") : tr("Kanten mit mehr als zwei Flächen aufgetrennt"));
  z(s.flaechenOhneDicke, s.flaechenOhneDicke === 1 ? tr("Fläche ohne Dicke offen gelassen (Druckfertig verdickt sie)") : tr("Flächen ohne Dicke offen gelassen (Druckfertig verdickt sie)"));
  const rest = maengelText(b.nachher);
  return `„${name}“: ${teile.length ? teile.join(", ") : tr("nichts zu reparieren")}${rest ? tr` – bleibt: ${rest}` : " – dicht"}${b.hautEntfernt ? `. ${HAUT_WEG_TEXT}` : ""}`;
}

// ── Ebenen-Schnitt ─────────────────────────────────────────────────────────────────────────────────────────
// Haut (netz/haut.ts): die Schnittfläche bringt neue Punkte, jede Hälfte hat eine andere Punktliste – beide ohne Haut.
// Ebene in Weltlage (Punkt + Normale); beide Hälften werden eigene Netzkörper („… oben“/„… unten“) in der Lage des
// Originals, die Schnittfläche ist gedeckelt. Eine leere Hälfte entfällt.
export async function netzSchneiden(id: string, ebene: { punkt: Vec3; normale: Vec3 }, o: { kontext?: SchrittKontext } = {}): Promise<string[]> {
  const kx = o.kontext ?? global;
  const n = kx.zustand().szene.objekte.get(id);
  if (n?.art !== "netz") throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Nur STL-Teile lassen sich so schneiden") : WERKSTATT_TEXTE.nurNetze, { reparierbar: false });
  const m = n.platzierung;
  // n·(M y) = n·p  ⇔  (Mᵀ n)·y = n·p − n·t
  const nw = ebene.normale;
  const lokal: Vec3 = [m[0] * nw[0] + m[1] * nw[1] + m[2] * nw[2], m[4] * nw[0] + m[5] * nw[1] + m[6] * nw[2], m[8] * nw[0] + m[9] * nw[1] + m[10] * nw[2]];
  const abstand = nw[0] * (ebene.punkt[0] - m[12]) + nw[1] * (ebene.punkt[1] - m[13]) + nw[2] * (ebene.punkt[2] - m[14]);
  const r = await netzDienst().anfrage("schneiden", { netz: n.netz, ebene: { normale: lokal, abstand } }, { signal: kx.signal });
  if (!r.oben || !r.unten) throw new NetzFehler("leer", inGefuehrt() ? tr("Die Ebene schneidet das STL-Teil nicht") : WERKSTATT_TEXTE.schneidetNicht, { reparierbar: false });
  const z = kx.zustand();
  // Erst die Hälften anlegen, dann das Original löschen (wie der Zerleger): liegt es allein in seiner Gruppe, bliebe die
  // sonst leer zurück und fiele weg – die Hälften zeigten auf eine Gruppe, die es nicht mehr gibt
  let s = z.szene;
  const neu: NetzObjekt[] = [];
  for (const [teil, wort] of [[r.oben, "oben"], [r.unten, "unten"]] as const) {
    const x: NetzObjekt = { ...alsNetzObjekt(n, teil), id: neueId(), name: `${n.name} ${wort}` };
    s = mitObjekt(s, x);
    neu.push(x);
  }
  s = ohneObjekte(s, [id]);
  kx.uebernehmen(tr`${n.name} schneiden`, { szene: s, auswahl: { objekte: neu.map((x) => x.id), teile: [] } });
  return neu.map((x) => x.id);
}
