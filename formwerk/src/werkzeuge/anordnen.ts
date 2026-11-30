// Spiegeln und Muster – Anordnen-Werkzeuge nur über Matrizen (Vorschau ohne Kernaufruf), dazu Schale
// (bearbeiten.schale, Kern `schale`).
//
// transform.spiegeln „Spiegeln“: Ebene X | Y | Z (Tasten x/y/z) senkrecht zur Achse durch die Hüllmitte der Auswahl,
//   oder ein Klick auf eine ebene Körperfläche bzw. Konstruktionsebene. Kopie (Taste K, Vorgabe an, gemerkt):
//   Standard ist die gespiegelte Kopie, K schaltet auf „an Ort und Stelle“. P' = S·P mit S = I − 2nnᵀ und
//   Verschiebung 2dn (gesäubert). Erzeuger-Teile sind danach gesperrt (Bestandsregel), Kurven werden eingebacken,
//   Netzkörper bekommen die Matrix (der Export dreht die Windung). Ein Schritt „Spiegeln an X (Kopie)“.
// transform.muster „Muster“: linear (Richtung X | Y | Z oder Klick auf eine gerade Kante, Anzahl mit Original,
//   Abstand) oder Kreis (Achse Z | X | Y durch die Hüllmitte oder durch einen angeklickten Punkt, Anzahl, Winkel
//   gesamt: 360 → gleichmäßig 360/n, sonst Winkel/(n − 1)). Vereinen aus → n − 1 Kopien in einer Gruppe „Muster n“
//   (Erzeuger bleiben je Kopie parametrisch), an → ein flacher Körper (Boolean). Anzahl > 200 abgelehnt.
// bearbeiten.schale „Schale“: ein Körper, angeklickte Flächen werden offen (Vorauswahl gilt), Wandstärke (Startwert 2),
//   Richtung innen | außen; Vorschau über den Kern, ein Schritt „Schale 2 mm“, Erzeuger werden flach.
//
// Zahlen in der Leiste: per Fern setzt „anzahl=4“ bzw. „2“ nur den Wert, „fertig“ übernimmt; in der Oberfläche
// übernimmt Enter, wenn sich nichts mehr geändert hat (erst Wert, dann Enter – wie beim Gehäuse).

import { batch } from "@preact/signals";
import { ebeneJetzt } from "../app/ebenen.ts";
import { vorschauBewegung, vorschauErsetzt, vorschauKoerper, vorschauListe, vorschauMatrix } from "../app/hilfen.ts";
import type { InfoZeile, Kontext, WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import type { Ebene, Handle, KoerperErgebnis, Matrix4, Tag, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { vorgabenLesen, vorgabenMerken } from "../zustand/einstellungen.ts";
import { anwenden, drehung, einheit, mal, matMal, minus, punkt, richtungAnwenden, saeubern, verschiebung } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { matrixAnwenden, transformIds, weltHuelle } from "./transform.ts";
import { weltMitHistorie } from "./verbinden.ts";
import { AUF_FLAECHE } from "./bohrung-ort.ts";
import { starrInvers } from "./bohrgeometrie.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const SPIEGELN_ID = "transform.spiegeln";
export const MUSTER_ID = "transform.muster";
export const SCHALE_ID = "bearbeiten.schale";
export const MUSTER_MAX = 200;
// Werkstatt, Werkbank und Klassisch behalten ihre Fachwörter, „Geführt“ sagt es in Alltagssprache. Die Werkstatt-Texte
// stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  ebene: tr("Eine ebene Fläche oder Konstruktionsebene anklicken – oder X/Y/Z"),
  kopien: tr("n − 1 Kopien in einer Gruppe (Erzeuger bleiben parametrisch)"),
  netzVereinen: tr("Netzkörper vereinen: über Netz-Boolean (erst Kopien, dann Netz → Boolean)"),
  nichtsGewaehlt: tr("Erst Objekte auswählen (Körper, Netzkörper, Kurven)"),
  schaleNetz: tr("Netzkörper: Schale geht nur mit Körpern"),
} as const;
// Hinweis beim Spiegeln, wenn der Klick keine ebene Fläche traf
export const spiegelEbeneHinweis = () => (inGefuehrt() ? tr("Eine ebene Fläche oder Hilfsebene anklicken – oder X/Y/Z") : WERKSTATT_TEXTE.ebene);
// Hinweis an der Wahl „Kopien“ im Muster
export const musterKopienHinweis = () => (inGefuehrt() ? tr("n − 1 Kopien in einer Gruppe (die Maße der Kopien bleiben änderbar)") : WERKSTATT_TEXTE.kopien);
// Ablehnung beim Vereinen eines Musters aus Netzkörpern („Geführt“: STL-Teilen)
export const musterNetzHinweis = () => (inGefuehrt() ? tr("STL-Teile vereinen: erst die Kopien anlegen, dann die STL-Teile verbinden (Befehl „STL-Teile verbinden oder abziehen“)") : WERKSTATT_TEXTE.netzVereinen);
type Achse = "x" | "y" | "z";
const ACHSE: Readonly<Record<Achse, Vec3>> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const zahl = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });
const mitteVon = (h: { min: Vec3; max: Vec3 }): Vec3 => [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2];

// ── Reine Helfer (anordnen-test.ts) ──────────────────────────────────────────────────────────────────────────

// Spiegelung an der Ebene durch p mit Normale n: x ↦ x − 2((x − p)·n)n, als Matrix (spaltenweise, gesäubert)
export function spiegelMatrix(n0: Vec3, p: Vec3): Matrix4 {
  const n = einheit(n0);
  const d = punkt(n, p);
  const s = (i: number, j: number) => (i === j ? 1 : 0) - 2 * n[i] * n[j];
  return saeubern([s(0, 0), s(1, 0), s(2, 0), 0, s(0, 1), s(1, 1), s(2, 1), 0, s(0, 2), s(1, 2), s(2, 2), 0, 2 * d * n[0], 2 * d * n[1], 2 * d * n[2], 1]);
}

// Muster-Matrizen der Kopien 1 … n − 1 (das Original ist 0)
export function musterMatrizen(o: { art: "linear"; richtung: Vec3; abstand: number; anzahl: number } | { art: "kreis"; achse: Vec3; punkt: Vec3; winkel: number; anzahl: number }): Matrix4[] {
  const aus: Matrix4[] = [];
  if (o.art === "linear") {
    const r = einheit(o.richtung);
    for (let i = 1; i < o.anzahl; i++) aus.push(saeubern(verschiebung(mal(r, o.abstand * i))));
    return aus;
  }
  const schritt = musterSchritt(o.winkel, o.anzahl);
  for (let i = 1; i < o.anzahl; i++) aus.push(saeubern(drehung(o.achse, schritt * i, o.punkt)));
  return aus;
}
// Winkel zwischen zwei Kopien: 360 → gleichmäßig 360/n, sonst Winkel/(n − 1)
export const musterSchritt = (winkel: number, anzahl: number) => (Math.abs(Math.abs(winkel) - 360) < 1e-9 ? winkel / anzahl : winkel / Math.max(1, anzahl - 1));

// ── Gemeinsam ────────────────────────────────────────────────────────────────────────────────────────────────

// Kopien wie Duplizieren (Namen, Satz-Ids, Einheiten; Erzeuger bleiben parametrisch) – auf einem Zustand, ohne Schritt
async function kopieren(k: Kontext, z: Zustand, ids: readonly string[]): Promise<{ z: Zustand; kopien: string[] }> {
  const dup = befehl("bearbeiten.duplizieren")?.ausfuehren;
  if (!dup) throw fehler(tr("Kopieren geht nicht: Duplizieren ist nicht angemeldet"));
  let aus: Zustand | null = null;
  const unter: Kontext = { ...k, quelle: "fern", parameter: undefined, zustand: () => ({ ...z, auswahl: { objekte: [...ids], teile: [] } }), uebernehmen: (_n, neu) => void (aus = neu) };
  await dup(unter);
  const fertig = aus as Zustand | null;
  if (!fertig) throw fehler(tr("Kopieren ging nicht"));
  return { z: fertig, kopien: [...fertig.auswahl.objekte] };
}

// Anzeige-Kopien (Matrizen) für die Vorschau – nur Körper (Netzkörper haben kein Kern-Handle)
function kopienZeigen(s: Szene, ids: readonly string[], matrizen: readonly Matrix4[]) {
  const liste = [];
  for (const m of matrizen)
    for (const id of ids) {
      const o = s.objekte.get(id);
      if (o?.art === "koerper") liste.push({ handle: o.handle, matrix: matMal(m, o.platzierung), stil: "kopie" as const });
    }
  vorschauListe.value = liste;
}
const vorschauWeg = () =>
  batch(() => {
    vorschauListe.value = [];
    vorschauBewegung.value = null;
  });

// Ebene einer angeklickten ebenen Körperfläche oder Konstruktionsebene (Welt); null, wenn der Punkt keine ist
// Ohne Objekt (per Fern „@x,y,z“): die ebene Fläche eines sichtbaren Körpers durch den Punkt (± 0,001 mm)
async function geklickteEbene(k: Kontext, objekt: string | undefined, tag: number | undefined, p?: Vec3): Promise<Ebene | null> {
  if (!objekt) {
    if (!p) return null;
    for (const x of k.zustand().szene.objekte.values()) {
      if (x.art !== "koerper" || !x.sichtbar) continue;
      const inv = starrInvers(x.platzierung);
      if (!inv) continue;
      const pL = anwenden(inv, p);
      for (const f of (await k.kern.anfrage("info", { handle: x.handle }, { signal: k.signal })).flaechen) {
        if (f.typ !== "eben" || !f.ebene || Math.abs(punkt(minus(pL, f.ebene.ursprung), f.ebene.normale)) > AUF_FLAECHE) continue;
        const m = await k.kern.anfrage("messen", { a: { punkt: pL }, b: { handle: x.handle, tag: f.tag } }, { signal: k.signal });
        if (m.abstand <= AUF_FLAECHE) return geklickteEbene(k, x.id, f.tag);
      }
    }
    return null;
  }
  const o = k.zustand().szene.objekte.get(objekt);
  if (o?.art === "ebene") return ebeneJetzt(o.id) ?? o.ebene;
  if (o?.art !== "koerper" || tag === undefined) return null;
  const f = (await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal })).flaechen.find((x) => x.tag === tag);
  if (f?.typ !== "eben" || !f.ebene) return null;
  const m = o.platzierung;
  return { ursprung: anwenden(m, f.mitte), normale: einheit(richtungAnwenden(m, f.ebene.normale)), xRichtung: einheit(richtungAnwenden(m, f.ebene.xRichtung)) };
}

// ── Spiegeln ─────────────────────────────────────────────────────────────────────────────────────────────────

async function spiegeln(k: Kontext) {
  const z0 = k.zustand();
  const gewaehlt = z0.auswahl.objekte.filter((id) => z0.szene.objekte.has(id));
  if (!gewaehlt.length) throw fehler(inGefuehrt() ? tr("Erst Objekte auswählen (Körper, STL-Teile, Kurven)") : WERKSTATT_TEXTE.nichtsGewaehlt);
  const ids = transformIds(z0.szene, gewaehlt).filter((id) => z0.szene.objekte.get(id)?.art !== "ebene");
  if (!ids.length) throw fehler(tr("Gesperrt – nichts zu spiegeln"));
  const nutzer = k.quelle === "nutzer";
  let kopie = !nutzer || vorgabenLesen(SPIEGELN_ID).kopie !== "aus";
  let achse: Achse = "x";
  const par = k.parameter as { ebene?: { ursprung: Vec3; normale: Vec3 }; kopie?: boolean } | undefined;
  if (par?.kopie !== undefined) kopie = par.kopie;
  let eigene: Ebene | null = par?.ebene ? { ...par.ebene, xRichtung: [1, 0, 0] } : null; // angeklickte Fläche/Ebene
  const mitte = mitteVon(await weltHuelle(k, ids));
  const matrix = () => (eigene ? spiegelMatrix(eigene.normale, eigene.ursprung) : spiegelMatrix(ACHSE[achse], mitte));
  const ebeneText = () => (eigene ? tr("der gewählten Ebene") : achse.toUpperCase());
  const zeigen = () =>
    batch(() => {
      if (kopie) {
        vorschauBewegung.value = null;
        kopienZeigen(k.zustand().szene, ids, [matrix()]);
      } else {
        vorschauListe.value = [];
        vorschauBewegung.value = { ids, matrix: matrix() };
      }
    });
  k.amEnde(vorschauWeg);
  zeigen();
  for (;;) {
    const gruppen: WahlGruppe[] = [
      {
        id: "ebene",
        name: tr("Ebene"),
        // Tasten x/y/z sind im Befehl reserviert (Achsen) – sie kommen als Achs-Antwort (achsen: true)
        optionen: (["x", "y", "z"] as const).map((a) => ({ wert: a, name: a.toUpperCase(), an: !eigene && achse === a, hinweis: tr`Ebene senkrecht zu ${a.toUpperCase()} durch die Mitte der Auswahl (Taste ${a})` })),
      },
      {
        id: "kopie",
        name: tr("Kopie"),
        taste: "k",
        optionen: [
          { wert: "an", name: tr("Kopie"), an: kopie, hinweis: tr("Das Original bleibt, die gespiegelte Kopie kommt dazu") },
          { wert: "aus", name: tr("An Ort und Stelle"), an: !kopie, hinweis: tr("Das Objekt selbst wird gespiegelt") },
        ],
      },
    ];
    const r = await k.frage({
      hinweis: tr`Spiegeln an ${ebeneText()}${kopie ? tr(" (Kopie)") : ""} – X/Y/Z oder Fläche/Ebene anklicken, K: Kopie, Enter übernimmt`,
      punkt: true,
      felder: [],
      fertigErlaubt: true,
      achsen: true,
      gruppen,
      info: [{ name: tr("Objekte"), wert: String(ids.length) }],
    });
    if (r.art === "achse" || (r.art === "wahl" && r.gruppe === "ebene")) {
      achse = (r.art === "achse" ? r.achse : r.wert) as Achse;
      eigene = null;
    } else if (r.art === "wahl" && r.gruppe === "kopie") {
      kopie = r.wert === "an";
      if (nutzer) vorgabenMerken(SPIEGELN_ID, { kopie: kopie ? "an" : "aus" });
    } else if (r.art === "punkt") {
      const e = await geklickteEbene(k, r.punkt.objekt, r.punkt.tag, r.punkt.p);
      if (!e) {
        k.ablehnen(spiegelEbeneHinweis());
        continue;
      }
      eigene = e;
    } else if (r.art === "fertig") break;
    zeigen();
  }
  const m = matrix();
  vorschauWeg();
  const z = k.zustand();
  if (kopie) {
    const { z: mitKopien, kopien } = await kopieren(k, z, ids);
    const s = await matrixAnwenden(k, mitKopien.szene, kopien, m);
    uebernehmenMitHinweisen(k, tr`Spiegeln an ${ebeneText()} (Kopie)`, { szene: s, auswahl: { objekte: kopien, teile: [] } }, []);
  } else {
    const s = await matrixAnwenden(k, z.szene, ids, m);
    uebernehmenMitHinweisen(k, tr`Spiegeln an ${ebeneText()}`, { szene: s, auswahl: z.auswahl }, []);
  }
}

// ── Muster ───────────────────────────────────────────────────────────────────────────────────────────────────

async function muster(k: Kontext) {
  const z0 = k.zustand();
  const gewaehlt = z0.auswahl.objekte.filter((id) => z0.szene.objekte.has(id));
  if (!gewaehlt.length) throw fehler(inGefuehrt() ? tr("Erst Objekte auswählen (Körper, STL-Teile, Kurven)") : WERKSTATT_TEXTE.nichtsGewaehlt);
  const ids = transformIds(z0.szene, gewaehlt).filter((id) => z0.szene.objekte.get(id)?.art !== "ebene");
  if (!ids.length) throw fehler(tr("Gesperrt – nichts zu vervielfältigen"));
  const fern = k.quelle !== "nutzer";
  const h = await weltHuelle(k, ids);
  let art: "linear" | "kreis" = "linear";
  let richtung: Achse | Vec3 = "x"; // Achse oder Richtung einer angeklickten Kante
  let achse: Achse = "z";
  let achsPunkt: Vec3 | null = null; // Kreis: angeklickter Punkt auf der Achse
  let anzahl = 3, abstand = Math.round(Math.max(10, (h.max[0] - h.min[0]) * 1.5)), winkel = 360;
  let vereinen = false;
  const roh = k.parameter as Parameters<typeof musterMatrizen>[0] | undefined;
  const par = roh?.art ? roh : undefined;
  if (par) { art = par.art; anzahl = par.anzahl; }
  const matrizen = () => par ? musterMatrizen(par.art === "kreis" ? { ...par, achse: (par.achse as unknown as { richtung: Vec3 }).richtung, punkt: (par.achse as unknown as { punkt: Vec3 }).punkt } : par) :
    art === "linear"
      ? musterMatrizen({ art, richtung: typeof richtung === "string" ? ACHSE[richtung] : richtung, abstand, anzahl })
      : musterMatrizen({ art, achse: ACHSE[achse], punkt: achsPunkt ?? mitteVon(h), winkel, anzahl });
  const zeigen = () => kopienZeigen(k.zustand().szene, ids, anzahl <= MUSTER_MAX ? matrizen() : []);
  k.amEnde(vorschauWeg);
  zeigen();
  const beschreibung = () => (art === "linear" ? `${anzahl} × ${zahl(abstand)} mm` : `${anzahl} × ${zahl(musterSchritt(winkel, anzahl))}°`);
  for (;;) {
    const felder = [
      { id: "anzahl", name: tr("Anzahl"), wert: anzahl },
      art === "linear" ? { id: "abstand", name: tr("Abstand"), einheit: "mm" as const, wert: abstand } : { id: "winkel", name: tr("Winkel"), einheit: "°" as const, wert: winkel },
    ];
    const gruppen: WahlGruppe[] = [
      { id: "art", name: tr("Art"), optionen: [{ wert: "linear", name: tr("Linear"), an: art === "linear" }, { wert: "kreis", name: tr("Kreis"), an: art === "kreis" }] },
      art === "linear"
        ? { id: "richtung", name: tr("Richtung"), optionen: (["x", "y", "z"] as const).map((a) => ({ wert: a, name: a.toUpperCase(), an: richtung === a })) }
        : { id: "achse", name: tr("Achse"), optionen: (["z", "x", "y"] as const).map((a) => ({ wert: a, name: a.toUpperCase(), an: achse === a })) },
      { id: "vereinen", name: tr("Vereinen"), optionen: [{ wert: "aus", name: tr("Kopien"), an: !vereinen, hinweis: musterKopienHinweis() }, { wert: "an", name: tr("Vereinen"), an: vereinen, hinweis: tr("Alles zu einem flachen Körper vereinen") }] },
    ];
    const info: InfoZeile[] = [{ name: tr("Muster"), wert: beschreibung() }, ...(anzahl > MUSTER_MAX ? [{ name: tr("Geht nicht"), wert: tr`höchstens ${MUSTER_MAX}` }] : [])];
    const r = await k.frage({
      hinweis: art === "linear" ? tr("Muster linear – Anzahl ⇥ Abstand, Richtung X/Y/Z oder gerade Kante anklicken, Enter übernimmt") : tr("Muster im Kreis – Anzahl ⇥ Winkel, Achse Z/X/Y durch die Mitte oder einen angeklickten Punkt, Enter übernimmt"),
      punkt: true,
      felder,
      fertigErlaubt: true,
      gruppen,
      info,
      beiEingabe: (w) => {
        if (w[0] !== null && w[0] !== undefined && w[0] >= 2) anzahl = Math.round(w[0]);
        if (w[1] !== null && w[1] !== undefined) art === "linear" ? (abstand = w[1]) : (winkel = w[1]);
        zeigen();
      },
    });
    if (r.art === "wahl") {
      if (r.gruppe === "art") art = r.wert === "kreis" ? "kreis" : "linear";
      else if (r.gruppe === "richtung") richtung = r.wert as Achse;
      else if (r.gruppe === "achse") (achse = r.wert as Achse), (achsPunkt = null);
      else if (r.gruppe === "vereinen") vereinen = r.wert === "an";
    } else if (r.art === "punkt") {
      const o = r.punkt.objekt ? k.zustand().szene.objekte.get(r.punkt.objekt) : undefined;
      if (art === "linear") {
        // gerade Kante: ihre Richtung (Welt)
        if (o?.art !== "koerper" || r.punkt.tag === undefined) {
          k.ablehnen(tr("Eine gerade Kante anklicken – oder X/Y/Z"));
          continue;
        }
        const kante = (await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal })).kanten.find((x) => x.tag === r.punkt.tag);
        if (kante?.typ !== "linie") {
          k.ablehnen(tr("Eine gerade Kante anklicken – oder X/Y/Z"));
          continue;
        }
        richtung = einheit(minus(anwenden(o.platzierung, kante.b), anwenden(o.platzierung, kante.a)));
      } else achsPunkt = r.punkt.p;
    } else if (r.art === "werte" || r.art === "feld") {
      const alt = [anzahl, abstand, winkel].join("|");
      const setzen = (id: string, v: unknown) => {
        if (typeof v !== "number" || !Number.isFinite(v)) return;
        if (id === "anzahl") anzahl = Math.round(v);
        else if (id === "abstand") abstand = v;
        else if (id === "winkel") winkel = v;
      };
      if (r.art === "feld") setzen(r.feld, r.wert);
      else r.werte.forEach((v, i) => setzen(felder[i]?.id ?? "", v));
      if (anzahl < 2) {
        anzahl = 2;
        k.ablehnen(tr("Mindestens 2 (mit dem Original)"));
        continue;
      }
      // Oberfläche: Enter ohne Änderung übernimmt
      if (!fern && r.art === "werte" && alt === [anzahl, abstand, winkel].join("|")) break;
    } else if (r.art === "fertig") break;
    zeigen();
  }
  if (anzahl > MUSTER_MAX) throw fehler(tr`Höchstens ${MUSTER_MAX} – Anzahl kleiner wählen`);
  const ms = matrizen();
  vorschauWeg();
  const z = k.zustand();
  if (vereinen) return musterVereinen(k, z, ids, ms, beschreibung());
  // Kopien je Matrix, in einer Gruppe „Muster n“
  let cur = z;
  const alle: string[] = [];
  for (const m of ms) {
    const { z: mit, kopien } = await kopieren(k, cur, ids);
    const s = await matrixAnwenden(k, mit.szene, kopien, m);
    cur = { ...mit, szene: s };
    alle.push(...kopien);
  }
  const namen = new Set(cur.szene.gruppen.map((g) => g.name));
  let nr = 1;
  while (namen.has(`Muster ${nr}`)) nr++;
  const gruppe = { id: neueId("g"), name: tr`Muster ${nr}`, offen: true };
  let s: Szene = { ...cur.szene, gruppen: [...cur.szene.gruppen, gruppe] };
  for (const id of alle) {
    const o = s.objekte.get(id);
    if (o) s = mitObjekt(s, { ...o, gruppe: gruppe.id } as SzObjekt);
  }
  uebernehmenMitHinweisen(k, tr`Muster ${beschreibung()}`, { szene: s, auswahl: { objekte: [...ids, ...alle], teile: [] } }, []);
}

// Vereinen: je Körper das Original mit seinen Kopien (in Weltlage) zu einem flachen Körper
async function musterVereinen(k: Kontext, z: Zustand, ids: readonly string[], ms: readonly Matrix4[], name: string) {
  let s = z.szene;
  const hinweise: string[] = [];
  for (const id of ids) {
    const o = s.objekte.get(id);
    if (o?.art === "netz") throw fehler(musterNetzHinweis());
    if (o?.art !== "koerper") continue;
    const welt = await weltMitHistorie(k, o);
    const werkzeuge: Handle[] = [];
    for (const m of ms) {
      const w = (await k.kern.anfrage("einbacken", { handle: o.handle, matrix: matMal(m, o.platzierung) }, { signal: k.signal })).handle;
      k.belegen(w);
      werkzeuge.push(w);
    }
    const r = await k.kern.anfrage("boolean", { art: "vereinen", ziel: welt.handle, werkzeuge }, { signal: k.signal });
    k.belegen(r.koerper);
    const info = await k.kern.anfrage("info", { handle: r.koerper }, { signal: k.signal });
    if (info.koerper > 1) hinweise.push(tr`‚${o.name}‘: die Kopien berühren sich nicht – ein Körper aus ${info.koerper} Teilen`);
    const neu = geometrieErsetzen(s, id, { handle: r.koerper, historien: [...(welt.historie ? [welt.historie] : []), r.historie], platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
    s = neu.szene;
    hinweise.push(...neu.hinweise);
  }
  uebernehmenMitHinweisen(k, tr`Muster ${name} (vereint)`, { szene: s, auswahl: { objekte: [...ids], teile: [] } }, hinweise);
}

// ── Schale ───────────────────────────────────────────────────────────────────────────────────────────────────

// Fläche des Körpers am Punkt: der getroffene Tag, wenn er eine Fläche ist; sonst (Fang auf Ecke/Mitte/Kante, Fern
// „@x,y,z“) die Fläche, auf der der Punkt liegt (± 0,001 mm) – ebene zuerst
async function flaecheAmPunkt(k: Kontext, o: Extract<SzObjekt, { art: "koerper" }>, p: Vec3, tag: Tag | undefined): Promise<Tag | null> {
  const info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
  if (tag !== undefined && info.flaechen.some((f) => f.tag === tag)) return tag;
  const inv = starrInvers(o.platzierung);
  if (!inv) return null;
  const pL = anwenden(inv, p);
  const kandidaten = [...info.flaechen].sort((a, b) => Number(b.typ === "eben") - Number(a.typ === "eben"));
  for (const f of kandidaten) {
    const m = await k.kern.anfrage("messen", { a: { punkt: pL }, b: { handle: o.handle, tag: f.tag } }, { signal: k.signal });
    if (m.abstand <= AUF_FLAECHE) return f.tag;
  }
  return null;
}

async function schale(k: Kontext) {
  const z0 = k.zustand();
  const flaechen = z0.auswahl.teile.filter((t) => t.art === "flaeche");
  const id = flaechen[0]?.objekt ?? (z0.auswahl.objekte.length === 1 ? z0.auswahl.objekte[0] : undefined);
  const o = id ? z0.szene.objekte.get(id) : undefined;
  if (o?.art === "netz") throw fehler(inGefuehrt() ? tr("STL-Teil: Schale geht nur mit Körpern") : WERKSTATT_TEXTE.schaleNetz);
  if (o?.art !== "koerper") throw fehler(tr("Einen Körper wählen (oder Flächen eines Körpers, die offen bleiben)"));
  if (o.gesperrt) throw fehler(tr`‚${o.name}‘ ist gesperrt`);
  const fern = k.quelle !== "nutzer";
  const offen = new Set<Tag>(flaechen.filter((t) => t.objekt === o.id).map((t) => t.tag));
  let dicke = 2; // Startwert
  let richtung: "innen" | "aussen" = "innen";
  const schluessel = () => `${dicke}|${richtung}|${[...offen].sort((a, b) => a - b).join(",")}`;
  const rechnen = (s: string) => {
    const [d, rr, t] = s.split("|");
    return k.kern.anfrage("schale", { koerper: o.handle, offen: t ? t.split(",").map(Number) : [], dicke: Number(d), richtung: rr as "innen" | "aussen" }, { signal: k.signal });
  };
  const v = new Vorschau<string, KoerperErgebnis>(
    async (s) => {
      const r = await rechnen(s);
      k.belegen(r.koerper);
      return r;
    },
    (r) => k.freigeben(r.koerper),
  );
  let vorschauFehler: string | null = null;
  // Das Original erst ausblenden, wenn eine Vorschau da ist – sonst ginge der erste Klick auf eine Fläche ins Leere
  v.onAenderung = (s) =>
    batch(() => {
      vorschauKoerper.value = s.ergebnis?.koerper ?? null;
      vorschauErsetzt.value = s.ergebnis ? o.id : null;
      vorschauFehler = s.fehler?.message ?? null;
    });
  vorschauMatrix.value = o.platzierung;
  k.amEnde(() => {
    v.verwerfen();
    batch(() => {
      vorschauKoerper.value = null;
      vorschauErsetzt.value = null;
      vorschauMatrix.value = null;
    });
  });
  const setzen = () => offen.size > 0 && dicke > 0 && v.setze(schluessel());
  setzen();
  for (;;) {
    const r = await k.frage({
      hinweis: tr`Schale ${zahl(dicke)} mm ${richtung === "innen" ? "innen" : tr("außen")} – Flächen anklicken, die offen bleiben, Enter übernimmt`,
      punkt: true,
      felder: [{ id: "dicke", name: tr("Wandstärke"), einheit: "mm", wert: dicke }],
      fertigErlaubt: true,
      gruppen: [{ id: "richtung", name: tr("Richtung"), optionen: [{ wert: "innen", name: tr("Innen"), an: richtung === "innen" }, { wert: "aussen", name: tr("Außen"), an: richtung === "aussen" }] }],
      info: [{ name: tr("Offen"), wert: String(offen.size) }, ...(o.erzeuger ? [{ name: tr("Hinweis"), wert: tr`macht ‚${o.name}‘ flach` }] : []), ...(vorschauFehler ? [{ name: tr("Geht nicht"), wert: vorschauFehler }] : [])],
      beiEingabe: (w) => {
        if (w[0] && w[0] > 0) {
          dicke = w[0];
          setzen();
        }
      },
    });
    if (r.art === "wahl" && r.gruppe === "richtung") richtung = r.wert === "aussen" ? "aussen" : "innen";
    else if (r.art === "punkt") {
      const tag = await flaecheAmPunkt(k, o, r.punkt.p, r.punkt.objekt === o.id ? r.punkt.tag : undefined);
      if (tag === null) {
        k.ablehnen(tr`Eine Fläche von ‚${o.name}‘ anklicken`);
        continue;
      }
      if (offen.has(tag)) offen.delete(tag);
      else offen.add(tag);
    } else if (r.art === "werte" || r.art === "feld") {
      const w = r.art === "werte" ? r.werte[0] : r.wert;
      if (typeof w !== "number" || !(w > 0)) {
        k.ablehnen(tr("Die Wandstärke muss größer als 0 sein"));
        continue;
      }
      const gleich = Math.abs(w - dicke) < 1e-12;
      dicke = w;
      if (!fern && r.art === "werte" && gleich) break; // Oberfläche: Enter ohne Änderung übernimmt
    } else if (r.art === "fertig") break;
    setzen();
  }
  if (!offen.size) throw fehler(tr("Für eine Schale mindestens eine Fläche öffnen (anklicken)"));
  await v.untaetig();
  const fertig = v.passtZu(schluessel()) ? v.uebernehmen()! : await rechnen(schluessel());
  const neu = geometrieErsetzen(k.zustand().szene, o.id, { handle: fertig.koerper, historien: [fertig.historie] });
  uebernehmenMitHinweisen(k, tr`Schale ${zahl(dicke)} mm${richtung === "aussen" ? tr(" außen") : ""}`, { szene: neu.szene, auswahl: { objekte: [o.id], teile: [] } }, neu.hinweise);
}

let angemeldet = false;
export function anordnenAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(SPIEGELN_ID, spiegeln);
  ausfuehrungSetzen(MUSTER_ID, muster);
  ausfuehrungSetzen(SCHALE_ID, schale);
}
