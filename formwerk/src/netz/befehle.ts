// Befehle für Netzkörper: Netz-Boolean (auch Körper ↔ Netz), Netz reparieren, Netz schneiden. Sie melden
// sich selbst an (Eintrag + Ausführung), damit katalog.ts unberührt bleibt – start.tsx ruft netzBefehleAnmelden().
// Fehler je Operand mit Reparatur-Angebot: ist ein Netz nicht dicht, fragt der Boolean „Reparieren und erneut
// versuchen“ (R) statt still zu scheitern (wie Blender, nur besser geführt).

import { type Kontext, meldung } from "../befehle/rahmen.ts";
import { befehl, befehlAnmelden, type Befehl } from "../befehle/register.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { NETZ_BOOLEAN_NAMEN, netzBoolean, type NetzObjekt, netzReparieren, netzSchneiden, reparaturText, type SchrittKontext } from "./objekte.ts";
import { type BooleanNetzArt, NetzFehler } from "./typen.ts";
import { UMWANDELN_BEFEHL, umwandelnBefehl } from "../umwandeln/befehl.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";
import { DRUCKFERTIG_BEFEHL, druckfertigBefehl } from "./druckfertig-befehl.ts";
import { cosplayBefehleAnmelden } from "../cosplay/befehl.ts";
import { freiformBefehleAnmelden } from "../freiform/befehle.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht. Die
// Beschreibungen für „Geführt“ stehen in befehle/alltag.ts.
const WERKSTATT_TEXTE = {
  zuWenige: tr("Mindestens zwei Körper oder Netze wählen – das erste ist das Ziel, die übrigen werden verbraucht"),
  hinweis: (art: string) => tr`Netz-${art}: Ergebnis ist ein Netzkörper – Enter übernimmt`,
  mehrere: tr("Einen oder mehrere Netzkörper wählen"),
  einen: tr("Einen Netzkörper wählen"),
} as const;

const schritt = (k: Kontext): SchrittKontext => ({ zustand: () => k.zustand(), uebernehmen: (n, z) => k.uebernehmen(n, z), signal: k.signal });
const melden = (text: string) => void (meldung.value = { text, art: "info" });

async function booleanBefehl(k: Kontext) {
  const ids = k.zustand().auswahl.objekte.filter((id) => ["koerper", "netz"].includes(k.zustand().szene.objekte.get(id)?.art ?? ""));
  if (ids.length < 2) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Mindestens zwei Körper oder STL-Teile wählen – das erste ist das Ziel, die übrigen werden verbraucht") : WERKSTATT_TEXTE.zuWenige, { reparierbar: false });
  let art: BooleanNetzArt = "abziehen";
  for (;;) {
    const r = await k.frage({
      hinweis: inGefuehrt() ? tr`STL-Teile ${NETZ_BOOLEAN_NAMEN[art].toLowerCase()}: Ergebnis ist ein STL-Teil – Enter übernimmt` : WERKSTATT_TEXTE.hinweis(NETZ_BOOLEAN_NAMEN[art]),
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      wahl: (["vereinen", "abziehen", "schneiden"] as const).map((a) => ({ wert: a, name: NETZ_BOOLEAN_NAMEN[a], taste: { vereinen: "v", abziehen: "a", schneiden: "s" }[a], an: a === art })),
    });
    if (r.art === "wahl") {
      art = r.wert as BooleanNetzArt;
      continue;
    }
    break;
  }
  for (let versuch = 0; ; versuch++) {
    try {
      await netzBoolean(art, ids, { kontext: schritt(k) });
      return;
    } catch (e) {
      if (!(e instanceof NetzFehler) || !e.reparierbar || e.operand === undefined || versuch > 0) throw e;
      const id = ids[e.operand];
      const w = await k.frage({
        hinweis: e.message,
        punkt: false,
        felder: [],
        fertigErlaubt: false,
        wahl: [
          { wert: "reparieren", name: tr("Reparieren und erneut versuchen"), taste: "r" },
          { wert: "abbrechen", name: tr("Abbrechen"), taste: "n" },
        ],
      });
      if (w.art !== "wahl" || w.wert !== "reparieren") return;
      const b = await netzReparieren([id], { kontext: schritt(k) });
      const name = k.zustand().szene.objekte.get(id)?.name ?? id;
      melden(reparaturText(name, b.get(id)!));
    }
  }
}

async function reparierenBefehl(k: Kontext) {
  const z = k.zustand();
  const ids = z.auswahl.objekte.filter((id) => z.szene.objekte.get(id)?.art === "netz");
  if (!ids.length) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Ein oder mehrere STL-Teile wählen") : WERKSTATT_TEXTE.mehrere, { reparierbar: false });
  const b = await netzReparieren(ids, { kontext: schritt(k) });
  const s = k.zustand().szene;
  melden([...b].map(([id, r]) => reparaturText(s.objekte.get(id)?.name ?? id, r)).join(" · "));
}

// Schnitt quer zu X, Y oder Z in einer getippten Höhe (Vorgabe: Mitte des Netzes in Weltlage)
async function schneidenBefehl(k: Kontext) {
  const z = k.zustand();
  const id = z.auswahl.objekte.find((x) => z.szene.objekte.get(x)?.art === "netz");
  if (!id) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Ein STL-Teil wählen") : WERKSTATT_TEXTE.einen, { reparierbar: false });
  const o = z.szene.objekte.get(id) as NetzObjekt;
  let achse: 0 | 1 | 2 = 2;
  const mitte = weltMitte(o);
  for (;;) {
    const r = await k.frage({
      hinweis: tr`„${o.name}“ quer zu ${"XYZ"[achse]} schneiden – Lage tippen, Enter schneidet`,
      punkt: false,
      felder: [{ id: "Lage", name: tr("Lage"), einheit: "mm", wert: Math.round(mitte[achse] * 1000) / 1000 }],
      fertigErlaubt: true,
      wahl: (["x", "y", "z"] as const).map((a, i) => ({ wert: a, name: tr`quer zu ${a.toUpperCase()}`, taste: a, an: i === achse })),
    });
    if (r.art === "wahl") {
      achse = ({ x: 0, y: 1, z: 2 } as const)[r.wert as "x" | "y" | "z"];
      continue;
    }
    const lage = r.art === "werte" && Number.isFinite(r.werte[0]) ? r.werte[0] : mitte[achse];
    const punkt: Vec3 = [0, 0, 0];
    punkt[achse] = lage;
    const normale: Vec3 = [0, 0, 0];
    normale[achse] = 1;
    await netzSchneiden(id, { punkt, normale }, { kontext: schritt(k) });
    return;
  }
}

function weltMitte(o: NetzObjekt): Vec3 {
  const p = o.netz.positionen, m = o.platzierung;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const w = m[a] * p[i] + m[4 + a] * p[i + 1] + m[8 + a] * p[i + 2] + m[12 + a];
      if (w < min[a]) min[a] = w;
      if (w > max[a]) max[a] = w;
    }
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

export const NETZ_BEFEHLE: Befehl[] = [
  {
    id: "netz.boolean", name: tr("Netz-Boolean"), gruppe: "koerper", typ: "werkzeug", kategorie: "kombinieren", kontext: { rang: 33, wenn: ["netz"] }, symbol: "◒", braucht: ["koerper"],
    suchbegriffe: ["mesh boolean", "netz", "stl", "vereinen", "abziehen", "schneiden", "union", "difference", "intersect", "manifold"],
    beschreibung: tr("Netze und Körper vereinen, abziehen oder schneiden – das Ergebnis ist ein Netzkörper (Art mit V/A/S)"),
    ausfuehren: booleanBefehl,
  },
  {
    id: "netz.reparieren", name: tr("Netz reparieren"), gruppe: "koerper", typ: "werkzeug", kategorie: "netz", kontext: { rang: 31, wenn: ["netz"] }, symbol: "✚", braucht: ["koerper"],
    suchbegriffe: ["repair", "mesh", "stl", "make manifold", "löcher", "loch", "dicht", "normalen", "reparatur"],
    beschreibung: tr("Netzkörper dicht machen: verschweißen, Innenflächen und Entartetes entfernen, Löcher schließen, Normalen ausrichten"),
    ausfuehren: reparierenBefehl,
  },
  {
    id: "netz.schneiden", name: tr("Netz schneiden"), gruppe: "koerper", typ: "werkzeug", kategorie: "netz", kontext: { rang: 32, wenn: ["netz"] }, symbol: "⊟", braucht: ["koerper"],
    suchbegriffe: ["split", "plane cut", "ebene", "teilen", "zerteilen", "mesh", "stl"],
    beschreibung: tr("Netzkörper an einer Ebene quer zu X, Y oder Z in zwei geschlossene Teile schneiden"),
    ausfuehren: schneidenBefehl,
  },
  // 0.96 STL → echter Körper (src/umwandeln/)
  {
    id: UMWANDELN_BEFEHL, name: tr("In Körper umwandeln"), leistenName: tr("Um\u00adwandeln"), gruppe: "koerper", typ: "werkzeug", kategorie: "netz", kontext: { rang: 34, wenn: ["netz"] }, symbol: "⬡", braucht: ["koerper"],
    suchbegriffe: ["stl zu koerper", "stl zu körper", "in koerper umwandeln", "netz zu koerper", "mesh to solid", "mesh convert", "convert", "umwandeln", "brep", "step aus stl", "flaechen erkennen", "zylinder erkennen", "kegel erkennen", "rundung erkennen", "rueckfuehren", "reverse engineering", "stl", "mesh"],
    beschreibung: tr("Geschlossenen Netzkörper in einen echten Körper umwandeln: Ebenen, Zylinder (Bohrungen, Bolzen, Rundungen) Kegel (Fasen, Senkungen) und Tori (Rundungen an runden Kanten) werden erkannt, der Rest bleibt facettiert – danach gehen Push/Pull, Fasen und Bohrungen"),
    ausfuehren: umwandelnBefehl,
  },
  // Rüstung druckfertig (Etappe 5): prüfen, Innenteile entfernen, verdicken, Wand messen
  {
    id: DRUCKFERTIG_BEFEHL, name: tr("Druckfertig machen"), leistenName: tr("Druck\u00adfertig"), gruppe: "koerper", typ: "werkzeug", kategorie: "netz", symbol: "▣", braucht: ["koerper"],
    suchbegriffe: ["druckfertig", "verdicken", "wandstärke", "wandstaerke", "wand", "schale", "hohl", "rüstung", "ruestung", "fläche verdicken", "innenteile", "mindestwand", "thicken", "solidify", "shell", "wall thickness", "printable", "armor", "stl", "mesh"],
    beschreibung: tr("Netzkörper (z. B. importiertes Rüstungsteil) druckfertig machen: prüfen, eingeschlossene Innenteile entfernen, zur Schale fester Wandstärke verdicken (offene Flächen beidseitig, geschlossene nach innen oder außen) und die Wand gegen eine Mindestwand messen"),
    ausfuehren: druckfertigBefehl,
  },
];

let angemeldet = false;
export function netzBefehleAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  for (const b of NETZ_BEFEHLE) if (!befehl(b.id)) befehlAnmelden(b);
  cosplayBefehleAnmelden(); // „An Gliederpuppe anpassen“ (Netzteil mit Skelett)
  freiformBefehleAnmelden(); // 1.6: Freiform & organisches 3D-Modellieren
}
