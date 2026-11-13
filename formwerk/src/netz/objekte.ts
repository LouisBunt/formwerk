// Netzkörper in der Szene (G11b): anlegen, Boolean (Netz ∪ Netz, Körper ↔ Netz), reparieren, an einer Ebene
// schneiden – je ein Verlaufsschritt (Rückgängig wie überall). Löschen, Duplizieren, Verschieben und Speichern
// laufen über die allgemeinen Wege (Objektart „netz“, Platzierung, projekt.ts).
//
// ── API für F0-2 (Import) ────────────────────────────────────────────────────────────────────────────────────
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
import { netzDienst } from "./dienst.ts";
import { maengelText } from "./netz.ts";
import { type BooleanNetzArt, NetzFehler, type NetzBericht, type NetzDaten, type NetzOperand, type ReparaturBericht } from "./typen.ts";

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
  return m ? `„${name}“ ist nicht dicht: ${m} – „Netz reparieren“ schließt das meist` : null;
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
  kx.uebernehmen(o.schritt ?? `${name} anlegen`, { szene: mitObjekt(z.szene, obj), auswahl: o.auswaehlen === false ? z.auswahl : { objekte: [obj.id], teile: [] } });
  const m = maengelMeldung(name, bericht);
  if (m) meldung.value = { text: m, art: "info" };
  return obj.id;
}

// ── Boolean ────────────────────────────────────────────────────────────────────────────────────────────────
export const NETZ_BOOLEAN_NAMEN: Record<BooleanNetzArt, string> = { vereinen: "Vereinen", abziehen: "Abziehen", schneiden: "Schneiden" };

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
    if (!o) throw new NetzFehler("ungueltig", `Objekt ${id} gibt es nicht`, { reparierbar: false });
    if (o.art !== "koerper" && o.art !== "netz") throw new NetzFehler("ungueltig", `„${o.name}“ ist kein Körper und kein Netz`, { reparierbar: false });
    teile.push(o);
  }
  return teile;
}

// Rechnet den Boolean (ohne die Szene zu ändern). Körper werden tesselliert (Qualität „export“), alles in die Lage
// des Ziels gebracht. Ein Fehler nennt den Operanden beim Namen (NetzFehler.operand = Index in ids).
export async function netzBooleanRechnen(s: Szene, art: BooleanNetzArt, ids: readonly string[], o: { signal?: AbortSignal } = {}): Promise<{ netz: NetzDaten; ziel: Teil; werkzeuge: Teil[] }> {
  if (ids.length < 2) throw new NetzFehler("ungueltig", "Mindestens zwei Körper oder Netze wählen – das erste ist das Ziel", { reparierbar: false });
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
      const text = e.message.replace(/^Eingang \d+/, `„${t.name}“`);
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
    const text = `${masse === 1 ? "Ein Maß" : `${masse} Maße`} auf „${r.ziel.name}“ entfernt – das Ergebnis ist ein Netzkörper`;
    // Stufe und Ort einer Warnung bleiben (API-Review 1.1), nur der Text kommt dazu
    meldung.value = regeln ? { ...regeln, text: `${text} · ${regeln.text}` } : { text, art: "info" };
  }
  return r.ziel.id;
}

// ── Reparieren ─────────────────────────────────────────────────────────────────────────────────────────────
export async function netzReparieren(ids: readonly string[], o: { kontext?: SchrittKontext } = {}): Promise<Map<string, ReparaturBericht>> {
  const kx = o.kontext ?? global;
  const netze = ids.map((id) => kx.zustand().szene.objekte.get(id)).filter((x): x is NetzObjekt => x?.art === "netz");
  if (!netze.length) throw new NetzFehler("ungueltig", "Kein Netzkörper gewählt", { reparierbar: false });
  const aus = new Map<string, ReparaturBericht>();
  const neu = new Map<string, NetzDaten>();
  for (const n of netze) {
    const r = await netzDienst().anfrage("reparieren", { netz: n.netz }, { signal: kx.signal });
    berichte.set(r.netz, { ...r.bericht.nachher, aufbereitung: r.bericht.schritte.aufbereitung });
    aus.set(n.id, r.bericht);
    neu.set(n.id, r.netz);
  }
  const z = kx.zustand();
  let s = z.szene;
  for (const [id, netz] of neu) {
    const x = s.objekte.get(id);
    if (x?.art === "netz") s = mitObjekt(s, { ...x, netz });
  }
  kx.uebernehmen(netze.length === 1 ? `${netze[0].name} reparieren` : `${netze.length} Netze reparieren`, { szene: s, auswahl: z.auswahl });
  return aus;
}

// Kurzbericht einer Reparatur für die Meldung
export function reparaturText(name: string, b: ReparaturBericht): string {
  const s = b.schritte, teile: string[] = [];
  const z = (n: number, t: string) => n && teile.push(`${n.toLocaleString("de-DE")} ${t}`);
  z(s.aufbereitung.degeneriert + s.aufbereitung.doppelt, "entartete/doppelte Dreiecke entfernt");
  z(s.innenflaechen, "Innenflächen entfernt");
  z(s.nahGeschweisst, "Punkte verschweißt");
  z(s.flach, "flache Dreiecke aufgelöst");
  z(s.loecher, s.loecher === 1 ? "Loch geschlossen" : "Löcher geschlossen");
  z(s.umgedreht, "Dreiecke umgedreht");
  z(s.teileGewendet, "Teile gewendet");
  const rest = maengelText(b.nachher);
  return `„${name}“: ${teile.length ? teile.join(", ") : "nichts zu reparieren"}${rest ? ` – bleibt: ${rest}` : " – dicht"}`;
}

// ── Ebenen-Schnitt ─────────────────────────────────────────────────────────────────────────────────────────
// Ebene in Weltlage (Punkt + Normale); beide Hälften werden eigene Netzkörper („… oben“/„… unten“) in der Lage des
// Originals, die Schnittfläche ist gedeckelt. Eine leere Hälfte entfällt.
export async function netzSchneiden(id: string, ebene: { punkt: Vec3; normale: Vec3 }, o: { kontext?: SchrittKontext } = {}): Promise<string[]> {
  const kx = o.kontext ?? global;
  const n = kx.zustand().szene.objekte.get(id);
  if (n?.art !== "netz") throw new NetzFehler("ungueltig", "Nur Netzkörper lassen sich so schneiden", { reparierbar: false });
  const m = n.platzierung;
  // n·(M y) = n·p  ⇔  (Mᵀ n)·y = n·p − n·t
  const nw = ebene.normale;
  const lokal: Vec3 = [m[0] * nw[0] + m[1] * nw[1] + m[2] * nw[2], m[4] * nw[0] + m[5] * nw[1] + m[6] * nw[2], m[8] * nw[0] + m[9] * nw[1] + m[10] * nw[2]];
  const abstand = nw[0] * (ebene.punkt[0] - m[12]) + nw[1] * (ebene.punkt[1] - m[13]) + nw[2] * (ebene.punkt[2] - m[14]);
  const r = await netzDienst().anfrage("schneiden", { netz: n.netz, ebene: { normale: lokal, abstand } }, { signal: kx.signal });
  if (!r.oben || !r.unten) throw new NetzFehler("leer", "Die Ebene schneidet das Netz nicht", { reparierbar: false });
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
  kx.uebernehmen(`${n.name} schneiden`, { szene: s, auswahl: { objekte: neu.map((x) => x.id), teile: [] } });
  return neu.map((x) => x.id);
}
