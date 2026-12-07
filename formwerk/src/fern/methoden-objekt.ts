// Fern-Methode objekt.aendern: Name, sichtbar, gesperrt, Farbe, Im Export, Gruppe, Platzierung, Ausrichten
// und ein Merkmal (entfernen bzw. an einen neuen Ort) – je Aufruf EIN Verlaufsschritt durch uebernehmen() mit allen
// Nachführ-Haken (Ebenen, Maße, Druckhilfen). DOM-frei wie methoden-szene.ts (Test: scripts/fern-stapel-test.ts).
// Der Nutzer hat Vorrang (belegt, solange sein Befehl läuft); Fern sperrt, entsperren und Gesperrtes ändern kann nur er.
//
// Alle Kern-Arbeit (Hüllen, Merkmal nachrechnen) kommt zuerst, danach wird die Szene in einem Zug gebaut und
// übernommen – ohne Warten dazwischen, damit das Kern-Aufräumen keine frischen Handles erwischt.

import { infoVon } from "../app/infos.ts";
import { k, mitHerkunft, stand, uebernehmen, zustand } from "../app/zustand.ts";
import { bearbeitbar } from "../erzeuger/registry.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
import { alsBearbeitet, ankerAus, merkmalEntfernen, merkmaleNachrechnen } from "../werkzeuge/merkmale.ts";
import { anwenden, einheit, invers, kreuz, laenge, mal, matMal, minus, punkt, saeubern, verschiebung } from "../werkzeuge/mathe.ts";
import type { BefehlKurz } from "./ergebnisse.ts";
import { objekteKurz } from "./kurzform.ts";
import { planBauen } from "./live-plan.ts";
import { fernHerkunft } from "./marken.ts";
import { abfragen, befehlFrei, kernNoetig, objektBild, objektRef, standPruefen } from "./methoden-szene.ts";
import type { Ergebnis, Params } from "./protokoll.ts";
import { SPERRE_STATTDESSEN } from "../szene/sperre.ts";
import { WERKSTOFFE, werkstoffVon } from "../daten/werkstoffe.ts";
import { FernFehler, type FernKontext } from "./verteiler.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Huelle = { min: Vec3; max: Vec3 };
const ACHSEN = ["x", "y", "z"] as const;
const AUF_EBENE_MM = 0.05; // so weit darf ein Merkmal-Ort neben der Ebene seiner Fläche liegen (wie Punkte im Befehl)

// Bildet die Matrix Quader auf Quader ab? Dann ist die Hülle aus den 8 Ecken der lokalen Hülle exakt (transform.ts).
const achsenTreu = (m: readonly number[]) => [0, 4, 8].every((c) => [m[c], m[c + 1], m[c + 2]].filter((v) => v !== 0).length === 1);

// Exakte Welt-Hülle eines Körpers, Netzkörpers, einer Kurve oder Fläche in der Lage m (null: ohne Ausdehnung)
export async function weltHuelle(o: SzObjekt, m: Matrix4 = o.platzierung as Matrix4): Promise<Huelle | null> {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const dazu = (p: Vec3) => {
    for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i]!, p[i]!)), (max[i] = Math.max(max[i]!, p[i]!));
  };
  if (o.art === "netz") {
    const q = o.netz.positionen;
    for (let i = 0; i + 2 < q.length; i += 3) dazu(anwenden(m, [q[i]!, q[i + 1]!, q[i + 2]!]));
  } else if ("handle" in o && achsenTreu(m)) {
    const l = await infoVon(o.handle);
    for (let e = 0; e < 8; e++) dazu(anwenden(m, [e & 1 ? l.max[0] : l.min[0], e & 2 ? l.max[1] : l.min[1], e & 4 ? l.max[2] : l.min[2]]));
  } else if ("handle" in o) {
    // gedreht: eingebacken gemessen (das Zwischen-Handle räumt der Kern später weg)
    const h = (await k().anfrage("einbacken", { handle: o.handle, matrix: m })).handle;
    const i = await k().anfrage("info", { handle: h });
    dazu(i.min);
    dazu(i.max);
  } else return null;
  return [...min, ...max].every(Number.isFinite) ? { min, max } : null;
}

const wert = (h: Huelle, achse: number, wie: "min" | "mitte" | "max") => (wie === "min" ? h.min[achse]! : wie === "max" ? h.max[achse]! : (h.min[achse]! + h.max[achse]!) / 2);

// „z min, x/y mitte“ – z zuerst (das Auflegen ist meist das Wichtigste), gleiche Ausrichtung zusammen
function ausrichtenText(a: NonNullable<Params<"objekt.aendern">["ausrichten"]>): string {
  const je = new Map<string, string[]>();
  for (const x of ["z", "x", "y"] as const) if (a[x]) je.set(a[x]!, [...(je.get(a[x]!) ?? []), x]);
  for (const [wie, achsen] of je) je.set(wie, [...achsen].sort());
  return [...je].map(([wie, achsen]) => `${achsen.join("/")} ${wie}`).join(", ");
}

function schrittName(p: Params<"objekt.aendern">, objekte: readonly SzObjekt[]): string {
  const wer = objekte.length === 1 ? objekte[0]!.name : `${objekte.length} Objekte`;
  const felder = (["name", "sichtbar", "gesperrt", "farbe", "imExport", "gruppe", "platzierung", "ausrichten", "merkmal", "darstellung", "werkstoff"] as const).filter((x) => p[x] !== undefined);
  if (felder.length === 1) {
    switch (felder[0]) {
      case "name":
        return `Umbenennen: ${p.name}`;
      case "sichtbar":
        return `${wer} ${p.sichtbar ? "einblenden" : "ausblenden"}`;
      case "gesperrt":
        return `${wer} ${p.gesperrt ? "sperren" : "entsperren"}`;
      case "farbe":
        return `Farbe: ${wer}`;
      case "gruppe":
        return p.gruppe === null ? `Aus der Gruppe: ${wer}` : `Gruppe „${p.gruppe}“: ${wer}`;
      case "ausrichten":
        return `Ausrichten (${ausrichtenText(p.ausrichten!)})`;
      case "platzierung":
        return `Platzieren: ${wer}`;
      case "merkmal":
        return p.merkmal!.entfernen ? `Merkmal entfernen: ${wer}` : `Merkmal versetzen: ${wer}`;
      case "darstellung":
        return p.darstellung === "quader" ? `Hüllquader: ${wer}` : p.darstellung === "konvex" ? `Konvexe Hülle: ${wer}` : `Normal zeigen: ${wer}`;
      case "werkstoff":
        return p.werkstoff === null ? `Werkstoff entfernen: ${wer}` : `Werkstoff „${werkstoffVon(p.werkstoff!)?.name ?? p.werkstoff}“: ${wer}`;
    }
  }
  return `Objekt ändern: ${wer} (${felder.join(", ")})`;
}

// Merkmal an einen neuen Ort auf einer ebenen Fläche desselben Körpers (ein Ort je Merkmal)
async function merkmalVersetzen(o: Koerper, p: NonNullable<NonNullable<Params<"objekt.aendern">["merkmal"]>["ort"]>, id: string, kx: FernKontext): Promise<{ koerper: Koerper; hinweise: string[] }> {
  const m = o.merkmale?.find((x) => x.id === id)!;
  if (m.orte.length !== 1) throw new FernFehler("verboten", `Merkmal ${id} hat ${m.orte.length} Orte – nur Merkmale mit einem Ort lassen sich versetzen`, {});
  if (o.basisHandle === undefined) throw new FernFehler("befehl_fehler", `„${o.name}“: Merkmale ohne basis – nicht nachrechenbar`, { text: "Merkmale ohne basis" });
  let tag = p.tag;
  if (tag === undefined) {
    if (!p.filter) throw new FernFehler("params", "ort braucht tag oder filter", { probleme: [{ pfad: "merkmal.ort", text: "tag oder filter angeben" }] });
    const { treffer } = await abfragen(o.id, "flaeche", p.filter);
    if (treffer.length !== 1) throw new FernFehler("nicht_gefunden", `Die Abfrage traf ${treffer.length} Flächen an „${o.name}“, gebraucht wird genau eine`, { was: "tag", treffer: treffer.length, erwartet: 1 });
    tag = treffer[0]!.tag;
  }
  const info = await infoVon(o.handle);
  const f = info.flaechen.find((x) => x.tag === tag);
  if (!f) throw new FernFehler("nicht_gefunden", `Fläche ${tag} gibt es an „${o.name}“ nicht – Abfrage (filter) nehmen`, { was: "tag", id: o.id, tag });
  if (f.typ !== "eben" || !f.ebene) throw new FernFehler("verboten", `Fläche ${tag} ist nicht eben – Merkmale sitzen auf ebenen Flächen`, {});
  const achse = einheit(f.ebene.normale);
  const lokal = anwenden(invers(o.platzierung as Matrix4), p.punkt);
  const d = punkt(minus(lokal, f.ebene.ursprung), achse);
  if (Math.abs(d) > AUF_EBENE_MM) throw new FernFehler("params", `Der Punkt liegt ${String(Math.round(Math.abs(d) * 1000) / 1000).replace(".", ",")} mm neben Fläche ${tag}`, { probleme: [{ pfad: "merkmal.ort.punkt", text: "Punkt auf die Fläche legen (teile_suchen nennt Mitte und Normale)" }] });
  const ort0 = m.orte[0]!;
  const p0 = minus(lokal, mal(achse, d));
  const q = minus(ort0.x, mal(achse, punkt(ort0.x, achse)));
  const x = laenge(q) > 1e-6 ? einheit(q) : einheit(kreuz(achse, Math.abs(achse[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  // Auf einer Bezugsfläche des Erzeugers mit Rahmen: Anker dazu, damit das Merkmal beim Nachrechnen der Wand folgt
  const bezug = o.erzeuger?.bezugsFlaechen?.find((b) => b.tag === tag && b.rahmen);
  const { anker: _alt, ...ohneAnker } = ort0;
  const ort = { ...ohneAnker, p: p0, achse, x, flaeche: tag, ...(bezug?.rahmen && { anker: ankerAus(bezug.rolle, bezug.rahmen as Parameters<typeof ankerAus>[1], p0, achse, x) }) };
  const { verwaist: _v, ...mOhne } = m;
  const merkmale = o.merkmale!.map((x0) => (x0.id === id ? { ...mOhne, orte: [ort] } : x0));
  kx.signal.throwIfAborted();
  const r = await merkmaleNachrechnen(k(), { basis: o.basisHandle, merkmale, signal: kx.signal });
  const tags = new Set((await k().anfrage("info", { handle: r.handle }, { signal: kx.signal })).flaechen.map((x0) => x0.tag));
  const hinweise = [...r.hinweise, ...(r.verwaist.includes(id) ? [`Merkmal ${id} trifft dort nicht – verwaist (nicht abgezogen)`] : [])];
  return { koerper: alsBearbeitet(o, { ...o, handle: r.handle, merkmale: r.merkmale, flaechenFarben: o.flaechenFarben.filter(([t]) => tags.has(t)) }), hinweise };
}

// objekt.aendern ohne Verteiler (auch als Stapel-Schritt)
export async function objektAendernFern(p: Params<"objekt.aendern">, kx: FernKontext): Promise<Ergebnis<"objekt.aendern"> | BefehlKurz> {
  standPruefen(p.erwarteterStand);
  befehlFrei("Objekt ändern");
  const objekte = [...new Map(p.ids.map((r) => objektRef(r)).map((o) => [o.id, o])).values()];
  const nurSperre = (["name", "sichtbar", "farbe", "imExport", "gruppe", "platzierung", "ausrichten", "merkmal", "darstellung", "werkstoff"] as const).every((x) => p[x] === undefined);
  // Objekt-Sperre (szene/sperre.ts): Fern sperrt, entsperren kann nur der Nutzer; Gesperrtes ändert Fern nicht
  for (const o of objekte) {
    if (!o.gesperrt) continue;
    if (p.gesperrt === false) throw new FernFehler("verboten", `„${o.name}“ (${o.id}) ist gesperrt – entsperren kann nur der Nutzer`, { stattdessen: SPERRE_STATTDESSEN });
    if (!nurSperre) throw new FernFehler("verboten", `„${o.name}“ (${o.id}) ist gesperrt – der Nutzer entsperrt es, dann geht die Änderung`, { stattdessen: SPERRE_STATTDESSEN });
  }
  const teilArt = (o: SzObjekt) => o.art === "koerper" || o.art === "netz";
  if (p.imExport !== undefined || p.platzierung !== undefined || p.ausrichten !== undefined || p.darstellung !== undefined || p.werkstoff !== undefined) {
    const falsch = objekte.find((o) => !teilArt(o));
    if (falsch) throw new FernFehler("verboten", `„${falsch.name}“ ist ein${falsch.art === "kurve" ? "e Kurve" : ` Objekt der Art ${falsch.art}`} – imExport, platzierung, ausrichten, darstellung und werkstoff gelten für Körper und Netzkörper`, { stattdessen: "Kurven und Ebenen mit formwerk_befehl verschieben (transform.verschieben)" });
  }
  const werkstoffNeu = typeof p.werkstoff === "string" ? werkstoffVon(p.werkstoff) : undefined;
  if (typeof p.werkstoff === "string" && !werkstoffNeu) {
    throw new FernFehler("nicht_gefunden", `Werkstoff „${p.werkstoff}“ gibt es nicht – verfügbar: ${WERKSTOFFE.map((w) => w.id).join(", ")}`, { was: "werkstoff", id: p.werkstoff });
  }
  if (p.merkmal && objekte[0]!.art !== "koerper") throw new FernFehler("verboten", `„${objekte[0]!.name}“ ist kein Körper – Merkmale tragen nur Körper`, {});
  if (p.merkmal && !(objekte[0] as Koerper).merkmale?.some((m) => m.id === p.merkmal!.id)) {
    const da = ((objekte[0] as Koerper).merkmale ?? []).map((m) => m.id);
    throw new FernFehler("nicht_gefunden", `„${objekte[0]!.name}“ hat kein Merkmal ${p.merkmal.id}${da.length ? ` – da sind: ${da.join(", ")}` : " – es hat keine Merkmale"}`, { was: "objekt", id: p.merkmal.id });
  }
  // Der Nutzer sieht, welche Objekte gemeint sind (kein Knopf im Katalog: nur Picks und Leuchten)
  if (kx.live) await kx.live.vorspiel(await planBauen({ befehl: "objekt.aendern", name: "Objekt ändern", parameter: { ...p, ids: undefined }, auswahl: { objekte: objekte.map((o) => o.id), teile: [] }, ohneWerkzeug: true }));
  if (p.ausrichten || p.merkmal) await kernNoetig(kx);
  const warnungen: string[] = [];

  // ── Kern zuerst: Hüllen fürs Ausrichten, das Merkmal ──
  const platz = new Map<string, Matrix4>();
  if (p.platzierung) for (const o of objekte) platz.set(o.id, saeubern(p.platzierung as Matrix4));
  let anObjekt: SzObjekt | null = null; // Bezug des Ausrichtens – muss beim Übernehmen noch derselbe sein
  if (p.ausrichten) {
    const a = p.ausrichten;
    let ziel: Huelle | null = null;
    if (a.an !== undefined && a.an !== "ursprung") {
      const an = (anObjekt = objektRef(a.an));
      ziel = await weltHuelle(an);
      if (!ziel) throw new FernFehler("verboten", `„${an.name}“ hat keine Ausdehnung – an: Körper, Netzkörper, Kurve oder Fläche`, {});
    }
    for (const o of objekte) {
      const h = await weltHuelle(o);
      if (!h) throw new FernFehler("verboten", `„${o.name}“ hat keine Ausdehnung`, {});
      const d: Vec3 = [0, 0, 0];
      ACHSEN.forEach((x, i) => {
        const wie = a[x];
        if (wie) d[i] = (ziel ? wert(ziel, i, wie) : 0) - wert(h, i, wie);
      });
      platz.set(o.id, saeubern(matMal(verschiebung(d), o.platzierung as Matrix4)));
    }
  }
  let merkmalKoerper: Koerper | null = null;
  if (p.merkmal) {
    const o = objekte[0] as Koerper;
    if (p.merkmal.entfernen) merkmalKoerper = await merkmalEntfernen(k(), o, p.merkmal.id, { signal: kx.signal });
    else {
      const r = await merkmalVersetzen(o, p.merkmal.ort!, p.merkmal.id, kx);
      merkmalKoerper = r.koerper;
      warnungen.push(...r.hinweise);
    }
  }

  // ── ab hier synchron: prüfen, Szene bauen, übernehmen ──
  kx.signal.throwIfAborted();
  standPruefen(p.erwarteterStand);
  befehlFrei("Objekt ändern");
  const z = zustand.peek();
  let szene: Szene = z.szene;
  // Ausgerichtet wurde an den Hüllen von vorhin – hat der Nutzer inzwischen den Bezug bewegt, gilt das nicht mehr
  if (anObjekt && szene.objekte.get(anObjekt.id) !== anObjekt) throw new FernFehler("stand_veraltet", `„${anObjekt.name}“ hat sich während des Rechnens geändert – erneut versuchen`, { stand: stand.peek() });
  // Gruppe: Id oder Name (ohne Groß/klein); ein neuer Name legt sie an
  let gruppe: string | undefined;
  if (typeof p.gruppe === "string") {
    let g = szene.gruppen.find((x) => x.id === p.gruppe);
    if (!g) {
      // Name: gleichnamige Gruppen gibt es nach jedem Baugruppen-Import (je Unterbaugruppe eine) – nicht still die erste
      const gleich = szene.gruppen.filter((x) => x.name.toLowerCase() === p.gruppe!.toLowerCase());
      if (gleich.length > 1) {
        const eltern = (x: (typeof gleich)[number]) => (x.eltern !== undefined ? szene.gruppen.find((y) => y.id === x.eltern)?.name : undefined);
        throw new FernFehler("mehrdeutig", `„${p.gruppe}“ heißen ${gleich.length} Gruppen – Id nehmen: ${gleich.slice(0, 10).map((x) => `${x.id}${eltern(x) ? ` (in „${eltern(x)}“)` : ""}`).join(", ")}`, {
          name: p.gruppe,
          kandidaten: gleich.slice(0, 20).map((x) => ({ id: x.id, name: x.name, art: "gruppe", ...(x.eltern !== undefined && { eltern: x.eltern }) })),
        });
      }
      g = gleich[0];
    }
    if (g) gruppe = g.id;
    else {
      gruppe = neueId("g");
      szene = { ...szene, gruppen: [...szene.gruppen, { id: gruppe, name: p.gruppe, offen: true }] };
    }
  }
  const geaendert: string[] = [];
  for (const alt of objekte) {
    // Objekt aus der Szene JETZT (falls sich seit dem Auflösen etwas geändert hat, gilt das Neue)
    const jetzt = szene.objekte.get(alt.id);
    if (!jetzt) throw new FernFehler("nicht_gefunden", `„${alt.name}“ (${alt.id}) gibt es nicht mehr`, { was: "objekt", id: alt.id });
    // Inzwischen gesperrt (vom Nutzer)? Dann wie beim Aufruf nur mit gesperrt: false
    if (jetzt.gesperrt && !alt.gesperrt && (p.gesperrt === false || !nurSperre)) throw new FernFehler("verboten", `„${jetzt.name}“ (${jetzt.id}) wurde eben gesperrt – der Nutzer entsperrt es, dann geht die Änderung`, { stattdessen: SPERRE_STATTDESSEN });
    // Die Ausrichtung ist aus Lage und Hülle von vorhin gerechnet – hat der Nutzer das Objekt inzwischen bewegt, gilt sie
    // nicht mehr (sonst überschriebe sie seine neue Lage)
    if (p.ausrichten && jetzt !== alt) throw new FernFehler("stand_veraltet", `„${alt.name}“ hat sich während des Rechnens geändert – erneut versuchen`, { stand: stand.peek() });
    const vorher = jetzt;
    let o: SzObjekt = jetzt;
    if (merkmalKoerper && jetzt.id === merkmalKoerper.id) {
      // Das Merkmal wurde am Objekt von vorhin gerechnet – hat es sich inzwischen geändert, gilt das nicht mehr
      if (jetzt !== alt) throw new FernFehler("stand_veraltet", `„${alt.name}“ hat sich während des Rechnens geändert – erneut versuchen`, { stand: stand.peek() });
      o = merkmalKoerper;
    }
    if (p.name !== undefined) o = { ...o, name: p.name };
    if (p.sichtbar !== undefined) o = { ...o, sichtbar: p.sichtbar };
    if (p.gesperrt !== undefined) o = { ...o, gesperrt: p.gesperrt };
    if (p.farbe !== undefined) {
      const { farbe: _f, ...rest } = o;
      o = (p.farbe === null ? rest : { ...rest, farbe: p.farbe }) as SzObjekt;
    }
    if (p.imExport !== undefined && teilArt(o)) o = { ...o, druckbar: p.imExport } as SzObjekt;
    if (p.darstellung !== undefined && teilArt(o) && ((o as { darstellung?: string }).darstellung ?? null) !== p.darstellung) {
      const { darstellung: _d, ...rest } = o as Extract<SzObjekt, { art: "koerper" | "netz" }>;
      o = (p.darstellung === null ? rest : { ...rest, darstellung: p.darstellung }) as SzObjekt;
    }
    if (p.werkstoff !== undefined && teilArt(o)) {
      const { werkstoff: _w, ...rest } = o as Extract<SzObjekt, { art: "koerper" | "netz" }>;
      o = (p.werkstoff === null ? rest : { ...rest, werkstoff: { id: werkstoffNeu!.id, name: werkstoffNeu!.name, dichte: werkstoffNeu!.dichte } }) as SzObjekt;
    }
    if (p.gruppe !== undefined) {
      const { gruppe: _g, ...rest } = o;
      o = (gruppe === undefined ? rest : { ...rest, gruppe }) as SzObjekt;
    }
    const m = platz.get(o.id);
    if (m) o = { ...o, platzierung: m } as SzObjekt;
    if (o === vorher) continue;
    const hatteErzeuger = "erzeuger" in vorher && vorher.erzeuger && bearbeitbar(vorher).ok;
    if (hatteErzeuger) {
      const b = bearbeitbar(o);
      if (!b.ok) warnungen.push(`${b.grund} – die Parameter bleiben gesperrt, bis das zurück ist`);
    }
    szene = mitObjekt(szene, o);
    geaendert.push(o.id);
  }
  const name = schrittName(p, objekte);
  if (szene !== z.szene) mitHerkunft(fernHerkunft(kx), () => uebernehmen(name, { szene, auswahl: z.auswahl }));
  else warnungen.push("nichts geändert – die Werte stehen schon so");
  const nachher = zustand.peek().szene;
  const da = geaendert.filter((id) => nachher.objekte.has(id));
  const st = stand.peek();
  if (p.ausgabe === undefined || p.ausgabe === "voll") return { name, neu: [], geaendert: da, entfernt: [], objekte: da.map((id) => objektBild(nachher.objekte.get(id)!)), warnungen, stand: st };
  return {
    ok: true,
    befehl: "objekt.aendern",
    status: "fertig",
    schritt: name,
    stand: st,
    neu: [],
    geaendert: p.ausgabe === "ids" ? da : await objekteKurz(da.map((id) => nachher.objekte.get(id)!)),
    entfernt: [],
    ...(warnungen.length && { warnungen }),
  };
}
