// Kompletter, skriptfreundlicher Befehlssatz freiform.* (jeweils exakt 1 Undo-Schritt, deterministisch,
// steuerbar über strukturierte `parameter` aus src/fern/parameter.ts ODER interaktive `antworten`).

import type { Vec3 } from "../kern2/protokoll.ts";
import { ausfuehrungSetzen, type Befehl, befehl, befehlAnmelden } from "../befehle/register.ts";
import type { Feld, Kontext as BefehlKontext, WahlGruppe } from "../befehle/rahmen.ts";

function anmelden(def: Befehl): void {
  if (befehl(def.id)) {
    if (def.ausfuehren) ausfuehrungSetzen(def.id, def.ausfuehren);
  } else {
    befehlAnmelden(def);
  }
}
import { mitObjekt, neueId, ohneObjekte, type SzObjekt, type Zustand } from "../szene/szene.ts";
import { EINS } from "../werkzeuge/mathe.ts";
import { pruefen } from "../netz/netz.ts";
import { tr } from "../sprache/sprache.ts";
import { kaefigAuswaehlen, type RichtungAngabe } from "./auswahl.ts";
import { anFormAnschmiegen, hindernisFeldBauen } from "./anschmiegen.ts";
import { freiformBooleschRechnen, freiformVerdickenRechnen, koerperZuFreiformNetz, type FormTeil } from "./bruecke.ts";
import {
  gitterAnlegen,
  gitterAuswerten,
  gitterBasisHolen,
  gitterBasisLeeren,
  gitterBasisSetzen,
  gitterRuhePunkte,
  gitterVerformen,
  type GitterFilter,
} from "./gitter.ts";
import { grundformErzeugen } from "./grundformen.ts";
import { freiformKlonen, kaefigKlonen, topologieBauen } from "./kaefig.ts";
import { pinselBahnAnwenden } from "./pinsel.ts";
import { freiformMaske } from "./modus.ts";
import { nahtAufbereiten, neuVernetzen, vereinfachen } from "./remesh.ts";
import { kaefigZuSubdNetz } from "./subd.ts";
import {
  FALLOFF_KURVEN,
  type FalloffKurve,
  type FreiformDaten,
  GRUNDFORM_ARTEN,
  type GrundformArt,
  PINSEL_ARTEN,
  type PinselArt,
  STANDARD_SYMMETRIE,
  type SubdStufe,
} from "./typen.ts";
import { deformerAnwenden, weicherZugAnwenden } from "./verformen.ts";
import {
  kaefigBruecke,
  kaefigExtrudieren,
  kaefigFase,
  kaefigInnenversatz,
  kaefigLoeschen,
  kaefigSchaerfeSetzen,
  kaefigSchleife,
} from "./werkzeuge-kaefig.ts";

export const FREIFORM_BEFEHL_IDS = [
  "freiform.grundform",
  "freiform.ausKoerper",
  "freiform.auswahl",
  "freiform.extrudieren",
  "freiform.innenversatz",
  "freiform.schleife",
  "freiform.fase",
  "freiform.bruecke",
  "freiform.loeschen",
  "freiform.schaerfe",
  "freiform.unterteilen",
  "freiform.verformen",
  "freiform.pinsel",
  "freiform.neuVernetzen",
  "freiform.vereinfachen",
  "freiform.boolesch",
  "freiform.verdicken",
  "freiform.gitter",
  "freiform.anschmiegen",
] as const;

type NetzSzObjekt = Extract<SzObjekt, { art: "netz" }>;

function hindernisseAufloesen(z: Zustand, zielId: string, explizit?: readonly string[]): FormTeil[] {
  const sammeln = (ids: readonly string[]): FormTeil[] => {
    const aus: FormTeil[] = [];
    for (const id of ids) {
      if (id === zielId) continue;
      const o = z.szene.objekte.get(id);
      if (o && (o.art === "koerper" || o.art === "netz")) aus.push(o);
    }
    return aus;
  };
  if (explizit && explizit.length > 0) return sammeln(explizit);
  const ausAuswahl = sammeln(z.auswahl.objekte);
  if (ausAuswahl.length > 0) return ausAuswahl;
  // Automatischer Rückfall: sichtbare Gliederpuppen-Teile (cosplay--figur) in der Szene erkennen
  const puppe: FormTeil[] = [];
  for (const o of z.szene.objekte.values()) {
    if (o.id === zielId || !o.sichtbar) continue;
    if ((o.art === "koerper" || o.art === "netz") && o.erzeuger?.art === "cosplay--figur") {
      puppe.push(o);
    }
  }
  return puppe;
}

function zielNetzHolen(z: Zustand, zielId?: string): NetzSzObjekt {
  const id = zielId ?? z.auswahl.objekte[0];
  if (!id) throw new Error(tr("Kein Freiform-Objekt gewählt"));
  const o = z.szene.objekte.get(id);
  if (!o || o.art !== "netz") throw new Error(tr("Gewähltes Objekt ist kein Freiform-Objekt"));
  return o;
}

function zielKaefigHolen(o: NetzSzObjekt): { kaefig: NonNullable<FreiformDaten["kaefig"]>; ff: FreiformDaten } {
  if (!o.freiform?.kaefig) {
    throw new Error(tr("Dieses Objekt hat keinen Kontrollkäfig mehr (bereits eingebacken oder neu vernetzt)"));
  }
  return { kaefig: o.freiform.kaefig, ff: o.freiform };
}

function mitFreiformAktualisiert(
  z: Zustand,
  o: NetzSzObjekt,
  ffNeu: FreiformDaten,
  netzNeu?: NetzSzObjekt["netz"],
): Zustand {
  const netz =
    netzNeu ??
    (ffNeu.kaefig ? kaefigZuSubdNetz(ffNeu.kaefig, ffNeu.subdStufe) : o.netz);
  const neuObj: NetzSzObjekt = {
    ...o,
    netz,
    freiform: ffNeu,
  };
  return {
    szene: mitObjekt(z.szene, neuObj),
    auswahl: { objekte: [o.id], teile: [] },
  };
}

// Hilfsfunktion für interaktive Parameter-Frage (mit direktem Durchreichen von ctx.parameter)
async function frageWerte(
  ctx: BefehlKontext,
  titel: string,
  felder: Feld[],
  gruppen?: WahlGruppe[],
): Promise<Record<string, unknown>> {
  const ergebnis: Record<string, unknown> = {};
  for (const f of felder) {
    const id = f.id ?? f.name;
    if (f.art === "schalter") ergebnis[id] = Boolean(f.an);
    else if (f.art === "text") ergebnis[id] = f.text ?? "";
    else ergebnis[id] = f.wert ?? f.leer ?? 0;
  }
  for (const g of gruppen ?? []) {
    const an = g.optionen.find((o) => o.an) ?? g.optionen[0];
    if (an) ergebnis[g.id] = an.wert;
  }

  while (true) {
    const a = await ctx.frage({
      hinweis: titel,
      punkt: false,
      fertigErlaubt: true,
      felder: felder.map((f) => {
        const id = f.id ?? f.name;
        const v = ergebnis[id];
        if (f.art === "schalter") return { ...f, an: Boolean(v) };
        if (f.art === "text") return { ...f, text: String(v ?? "") };
        return { ...f, wert: typeof v === "number" ? v : f.wert };
      }),
      ...(gruppen && {
        gruppen: gruppen.map((g) => ({
          ...g,
          optionen: g.optionen.map((o) => ({ ...o, an: o.wert === ergebnis[g.id] })),
        })),
      }),
    });
    if (a.art === "fertig") return ergebnis;
    if (a.art === "werte") {
      const zahlenFelder = felder.filter((f) => (!f.art || f.art === "zahl") && f.ort !== "seite");
      a.werte.forEach((w, i) => {
        const f = zahlenFelder[i];
        if (f && w !== null) ergebnis[f.id ?? f.name] = w;
      });
      if (ctx.quelle !== "fern") return ergebnis;
      continue;
    }
    if (a.art === "feld") {
      ergebnis[a.feld] = a.wert;
      continue;
    }
    if (a.art === "wahl") {
      if (a.gruppe) ergebnis[a.gruppe] = a.wert;
      continue;
    }
    if (a.art === "text") {
      const tf = felder.find((f) => f.art === "text" && f.ort !== "seite");
      if (tf) ergebnis[tf.id ?? tf.name] = a.text;
      return ergebnis;
    }
  }
}

function flaechenAufloesen(
  o: NetzSzObjekt,
  p: Record<string, unknown>,
): number[] {
  const { kaefig, ff } = zielKaefigHolen(o);
  if (Array.isArray(p.flaechen) && p.flaechen.length > 0) {
    return (p.flaechen as number[]).map((x) => Math.trunc(Number(x)));
  }
  if (p.richtung || p.bereich || p.treffer || p.symmetrieSeite) {
    return kaefigAuswaehlen(kaefig, {
      art: "flaeche",
      richtung: p.richtung as RichtungAngabe | undefined,
      normalenWinkel: typeof p.normalenWinkel === "number" ? p.normalenWinkel : undefined,
      bereich: p.bereich as { min: Vec3; max: Vec3 } | undefined,
      treffer: p.treffer as Vec3 | undefined,
      symmetrieSeite: p.symmetrieSeite as "+x" | "-x" | "mitte" | undefined,
    }).elemente;
  }
  if (ff.auswahl?.art === "flaeche" && ff.auswahl.elemente.length > 0) {
    return ff.auswahl.elemente;
  }
  // Fallback: oberste Fläche (+Z), damit interaktive Beispiele sofort sinnvoll greifen
  const oben = kaefigAuswaehlen(kaefig, { art: "flaeche", richtung: "+z" }).elemente;
  return oben.length > 0 ? oben : [0];
}

function kantenAufloesen(o: NetzSzObjekt, p: Record<string, unknown>): number[] {
  const { kaefig, ff } = zielKaefigHolen(o);
  if (Array.isArray(p.kanten) && p.kanten.length > 0) {
    return (p.kanten as number[]).map((x) => Math.trunc(Number(x)));
  }
  if (p.richtung || p.bereich || p.treffer || p.symmetrieSeite || p.schleife) {
    return kaefigAuswaehlen(kaefig, {
      art: "kante",
      richtung: p.richtung as RichtungAngabe | undefined,
      normalenWinkel: typeof p.normalenWinkel === "number" ? p.normalenWinkel : undefined,
      bereich: p.bereich as { min: Vec3; max: Vec3 } | undefined,
      treffer: p.treffer as Vec3 | undefined,
      symmetrieSeite: p.symmetrieSeite as "+x" | "-x" | "mitte" | undefined,
      schleife: p.schleife as "loop" | "ring" | undefined,
    }).elemente;
  }
  if (ff.auswahl?.art === "kante" && ff.auswahl.elemente.length > 0) {
    return ff.auswahl.elemente;
  }
  if (ff.auswahl?.art === "flaeche" && ff.auswahl.elemente.length > 0) {
    const topo = topologieBauen(kaefig);
    const set = new Set<number>();
    for (const fi of ff.auswahl.elemente) {
      for (const ei of topo.flaecheKanten[fi] ?? []) set.add(ei);
    }
    return [...set];
  }
  return [0];
}

const GRUNDFORM_NAMEN: Record<GrundformArt, string> = {
  quadkugel: tr("Quad-Kugel"),
  quader: tr("Freiform-Quader"),
  zylinder: tr("Freiform-Zylinder"),
  torus: tr("Freiform-Torus"),
  schale: tr("Rüstungs-Schale"),
  schaedel: tr("Schädel-Rohling"),
};

let angemeldet = false;

export function freiformBefehleAnmelden(): void {
  if (angemeldet && befehl("freiform.grundform")?.ausfuehren) return;
  angemeldet = true;

  // 1. freiform.grundform
  anmelden({
    id: "freiform.grundform",
    name: tr("Freiform-Grundform"),
    alltag: tr("Organische Grundform anlegen"),
    symbol: "◯",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "subd", "quadkugel", "schädel", "schale", "torus", "käfig", "organisch", "sculpt"],
    beschreibung: tr("Erzeugt eine organische Freiform-Grundform mit glattem Kontrollkäfig"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      let art: GrundformArt = (p.art as GrundformArt) ?? "quadkugel";
      let radius = typeof p.radius === "number" ? p.radius : 40;
      let segmente = typeof p.segmente === "number" ? p.segmente : 4;
      let subdStufe = (typeof p.subdStufe === "number" ? Math.max(0, Math.min(4, Math.round(p.subdStufe))) : 2) as SubdStufe;
      let symmetrieX = p.symmetrieX !== undefined ? Boolean(p.symmetrieX) : true;
      let schaerfe = typeof p.schaerfe === "number" ? p.schaerfe : 0;

      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Freiform-Grundform wählen"),
          [
            { id: "radius", name: tr("Radius"), einheit: "mm", wert: radius, min: 2, max: 2000 },
            { id: "subdStufe", name: tr("Glättung"), wert: subdStufe, min: 0, max: 4, schritt: 1, ort: "seite" },
            { id: "segmente", name: tr("Unterteilung"), wert: segmente, min: 2, max: 16, schritt: 1, ort: "seite" },
            { id: "schaerfe", name: tr("Kantenschärfe"), wert: schaerfe, min: 0, max: 1, schritt: 0.1, ort: "seite" },
            { id: "symmetrieX", name: tr("Spiegeln X"), art: "schalter", an: symmetrieX, ort: "seite" },
          ],
          [
            {
              id: "art",
              name: tr("Form"),
              optionen: GRUNDFORM_ARTEN.map((a) => ({ wert: a, name: GRUNDFORM_NAMEN[a], an: a === art })),
            },
          ],
        );
        art = (w.art as GrundformArt) ?? art;
        radius = Number(w.radius ?? radius);
        subdStufe = Math.max(0, Math.min(4, Math.round(Number(w.subdStufe ?? subdStufe)))) as SubdStufe;
        segmente = Math.max(2, Math.min(16, Math.round(Number(w.segmente ?? segmente))));
        schaerfe = Math.max(0, Math.min(1, Number(w.schaerfe ?? schaerfe)));
        symmetrieX = Boolean(w.symmetrieX);
      }

      const kaefig = grundformErzeugen({
        art,
        radius,
        mitte: p.mitte as Vec3 | undefined,
        groesse: p.groesse as [number, number, number] | undefined,
        hoehe: typeof p.hoehe === "number" ? p.hoehe : undefined,
        rohrRadius: typeof p.rohrRadius === "number" ? p.rohrRadius : undefined,
        wand: typeof p.wand === "number" ? p.wand : undefined,
        segmente,
        schaerfe,
      });
      const netz = kaefigZuSubdNetz(kaefig, subdStufe);
      const id = neueId("ff");
      const z = ctx.zustand();
      const obj: NetzSzObjekt = {
        id,
        name: typeof p.name === "string" ? p.name : GRUNDFORM_NAMEN[art],
        art: "netz",
        netz,
        platzierung: EINS,
        sichtbar: true,
        gesperrt: false,
        druckbar: true,
        freiform: {
          modus: "kaefig",
          subdStufe,
          symmetrie: { ...STANDARD_SYMMETRIE, x: symmetrieX },
          kaefig,
        },
      };
      ctx.uebernehmen(GRUNDFORM_NAMEN[art], {
        szene: mitObjekt(z.szene, obj),
        auswahl: { objekte: [id], teile: [] },
      });
    },
  });

  // 2. freiform.ausKoerper
  anmelden({
    id: "freiform.ausKoerper",
    name: tr("Körper zu Freiform"),
    alltag: tr("Teil frei modellierbar machen"),
    symbol: "⬡",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "umwandeln", "körper", "cosplay", "schale", "sculpt"],
    beschreibung: tr("Wandelt einen Körper in ein gleichmäßig unterteiltes Freiform-Modell um"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const zielId = typeof p.ziel === "string" ? p.ziel : z.auswahl.objekte[0];
      const o = zielId ? z.szene.objekte.get(zielId) : undefined;
      if (!o || o.art !== "koerper") throw new Error(tr("Bitte zuerst einen Körper wählen"));

      let kante = typeof p.zielKantenLaengeMm === "number" ? p.zielKantenLaengeMm : 0;
      let iterationen = typeof p.iterationen === "number" ? p.iterationen : 3;
      let symmetrieX = p.symmetrieX !== undefined ? Boolean(p.symmetrieX) : false;
      let behalten = Boolean(p.behalten);

      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Körper in Freiform umwandeln"), [
          { id: "zielKantenLaengeMm", name: tr("Feinheit (0 = automatisch)"), einheit: "mm", wert: kante, min: 0, max: 40 },
          { id: "symmetrieX", name: tr("Spiegeln X"), art: "schalter", an: symmetrieX, ort: "seite" },
          { id: "behalten", name: tr("Original behalten"), art: "schalter", an: behalten, ort: "seite" },
        ]);
        kante = Number(w.zielKantenLaengeMm ?? 0);
        symmetrieX = Boolean(w.symmetrieX);
        behalten = Boolean(w.behalten);
      }

      const mitGitter = Boolean(p.mitGitter);
      const gitterAufloesung = Array.isArray(p.gitterAufloesung) && p.gitterAufloesung.length === 3
        ? ([Number(p.gitterAufloesung[0]), Number(p.gitterAufloesung[1]), Number(p.gitterAufloesung[2])] as [number, number, number])
        : undefined;

      const res = await koerperZuFreiformNetz(ctx.kern, o, {
        zielKantenLaengeMm: kante > 0 ? kante : undefined,
        iterationen,
        symmetrie: { ...STANDARD_SYMMETRIE, x: symmetrieX },
        mitGitter,
        gitterAufloesung,
        signal: ctx.signal,
      });
      const neuId = behalten ? neueId("ff") : o.id;
      if (res.freiform.gitter) {
        gitterBasisSetzen(neuId, res.netz.positionen, res.freiform.gitter);
      }
      const neuObj: NetzSzObjekt = {
        id: neuId,
        name: behalten ? tr`${o.name} (Freiform)` : o.name,
        art: "netz",
        netz: res.netz,
        platzierung: o.platzierung,
        sichtbar: true,
        gesperrt: false,
        druckbar: true,
        ...(o.farbe && { farbe: o.farbe }),
        ...(o.gruppe && { gruppe: o.gruppe }),
        freiform: res.freiform,
      };
      const sz = behalten ? mitObjekt(z.szene, neuObj) : mitObjekt(ohneObjekte(z.szene, [o.id]), neuObj);
      ctx.uebernehmen(tr("Körper zu Freiform"), { szene: sz, auswahl: { objekte: [neuId], teile: [] } });
    },
  });

  // 3. freiform.auswahl
  anmelden({
    id: "freiform.auswahl",
    name: tr("Käfig-Auswahl"),
    alltag: tr("Punkte, Kanten oder Flächen wählen"),
    symbol: "⬚",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "auswahl", "schleife", "loop", "ring", "richtung"],
    beschreibung: tr("Wählt Punkte, Kanten oder Flächen am Kontrollkäfig nach Richtung, Bereich oder Schleife"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let art = (p.elementArt as "punkt" | "kante" | "flaeche") ?? "flaeche";
      let richtung = p.richtung as RichtungAngabe | undefined;
      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Elemente am Kontrollkäfig wählen"),
          [],
          [
            {
              id: "elementArt",
              name: tr("Element"),
              optionen: [
                { wert: "flaeche", name: tr("Flächen"), an: art === "flaeche" },
                { wert: "kante", name: tr("Kanten"), an: art === "kante" },
                { wert: "punkt", name: tr("Punkte"), an: art === "punkt" },
              ],
            },
            {
              id: "richtung",
              name: tr("Richtung"),
              optionen: [
                { wert: "+z", name: tr("Oben (+Z)"), an: true },
                { wert: "-z", name: tr("Unten (-Z)"), an: false },
                { wert: "-y", name: tr("Vorne (-Y)"), an: false },
                { wert: "+y", name: tr("Hinten (+Y)"), an: false },
                { wert: "+x", name: tr("Rechts (+X)"), an: false },
                { wert: "-x", name: tr("Links (-X)"), an: false },
              ],
            },
          ],
        );
        art = (w.elementArt as "punkt" | "kante" | "flaeche") ?? art;
        richtung = (w.richtung as RichtungAngabe) ?? "+z";
      }

      const neuWahl = kaefigAuswaehlen(
        kaefig,
        {
          art,
          indizes: Array.isArray(p.indizes) ? (p.indizes as number[]) : undefined,
          richtung,
          normalenWinkel: typeof p.normalenWinkel === "number" ? p.normalenWinkel : undefined,
          bereich: p.bereich as { min: Vec3; max: Vec3 } | undefined,
          symmetrieSeite: p.symmetrieSeite as "+x" | "-x" | "mitte" | undefined,
          treffer: p.treffer as Vec3 | undefined,
          schleife: p.schleife as "loop" | "ring" | undefined,
          modus: p.modus as "ersetzen" | "dazu" | "abziehen" | undefined,
        },
        ff.auswahl,
      );
      const ffNeu = freiformKlonen(ff);
      ffNeu.auswahl = neuWahl;
      ctx.uebernehmen(tr("Käfig-Auswahl"), mitFreiformAktualisiert(z, o, ffNeu, o.netz));
    },
  });

  // 4. freiform.extrudieren
  anmelden({
    id: "freiform.extrudieren",
    name: tr("Käfig herausziehen"),
    alltag: tr("Flächen herausziehen"),
    symbol: "⇪",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "extrudieren", "herausziehen", "hörner", "zacken", "käfig"],
    beschreibung: tr("Zieht gewählte Flächen des Kontrollkäfigs nach außen oder innen heraus"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let abstand = typeof p.abstand === "number" ? p.abstand : 15;
      let skalierung = typeof p.skalierung === "number" ? p.skalierung : 1;
      let einzeln = Boolean(p.einzeln);
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Flächen herausziehen"), [
          { id: "abstand", name: tr("Abstand"), einheit: "mm", wert: abstand, min: -1000, max: 1000 },
          { id: "skalierung", name: tr("Skalierung"), wert: skalierung, min: 0.05, max: 5, schritt: 0.05, ort: "seite" },
          { id: "einzeln", name: tr("Jede Fläche einzeln"), art: "schalter", an: einzeln, ort: "seite" },
        ]);
        abstand = Number(w.abstand ?? abstand);
        skalierung = Number(w.skalierung ?? skalierung);
        einzeln = Boolean(w.einzeln);
      }

      const fl = flaechenAufloesen(o, p);
      const res = kaefigExtrudieren(kaefig, fl, {
        abstand,
        vektor: p.vektor as Vec3 | undefined,
        einzeln,
        skalierung,
        symmetrie: ff.symmetrie,
      });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ffNeu.auswahl = res.auswahl;
      ctx.uebernehmen(tr("Käfig herausziehen"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 5. freiform.innenversatz
  anmelden({
    id: "freiform.innenversatz",
    name: tr("Käfig-Innenrand"),
    alltag: tr("Rahmen oder Vertiefung anlegen"),
    symbol: "▣",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "innenversatz", "inset", "rahmen", "rüstungsrand", "beschlag"],
    beschreibung: tr("Erzeugt einen sauberen Innenrahmen auf gewählten Flächen (optional mit Tiefe)"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let abstand = typeof p.abstand === "number" ? p.abstand : 0;
      let faktor = typeof p.faktor === "number" ? p.faktor : 0.25;
      let tiefe = typeof p.tiefe === "number" ? p.tiefe : 0;
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Innenrand auf Flächen erzeugen"), [
          { id: "faktor", name: tr("Anteil"), wert: faktor, min: 0.05, max: 0.9, schritt: 0.05 },
          { id: "tiefe", name: tr("Tiefe"), einheit: "mm", wert: tiefe, min: -500, max: 500, ort: "seite" },
        ]);
        faktor = Number(w.faktor ?? faktor);
        tiefe = Number(w.tiefe ?? tiefe);
      }

      const fl = flaechenAufloesen(o, p);
      const res = kaefigInnenversatz(kaefig, fl, {
        abstand: abstand > 0 ? abstand : undefined,
        faktor,
        tiefe,
        symmetrie: ff.symmetrie,
      });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ffNeu.auswahl = res.auswahl;
      ctx.uebernehmen(tr("Käfig-Innenrand"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 6. freiform.schleife
  anmelden({
    id: "freiform.schleife",
    name: tr("Schleifenschnitt"),
    alltag: tr("Unterteilungsschleife einfügen"),
    symbol: "⊞",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "schleife", "loopcut", "schnitt", "unterteilen"],
    beschreibung: tr("Schneidet eine neue Kantenschleife quer durch den Kontrollkäfig"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let anzahl = typeof p.anzahl === "number" ? p.anzahl : 1;
      let verschiebung = typeof p.verschiebung === "number" ? p.verschiebung : 0;
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Schleifenschnitt einfügen"), [
          { id: "anzahl", name: tr("Anzahl"), wert: anzahl, min: 1, max: 16, schritt: 1 },
          { id: "verschiebung", name: tr("Verschiebung"), wert: verschiebung, min: -0.95, max: 0.95, schritt: 0.05 },
        ]);
        anzahl = Math.round(Number(w.anzahl ?? anzahl));
        verschiebung = Number(w.verschiebung ?? verschiebung);
      }

      let startKante = typeof p.kante === "number" ? Math.trunc(p.kante) : -1;
      if (startKante < 0 && p.treffer) {
        startKante = kaefigAuswaehlen(kaefig, { art: "kante", treffer: p.treffer as Vec3 }).elemente[0] ?? 0;
      }
      if (startKante < 0) startKante = kantenAufloesen(o, p)[0] ?? 0;

      const res = kaefigSchleife(kaefig, startKante, { anzahl, verschiebung, symmetrie: ff.symmetrie });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ffNeu.auswahl = res.auswahl;
      ctx.uebernehmen(tr("Schleifenschnitt"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 7. freiform.fase
  anmelden({
    id: "freiform.fase",
    name: tr("Käfig-Fase"),
    alltag: tr("Käfigkanten abschrägen"),
    symbol: "◿",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "fase", "bevel", "kante", "abschrägen"],
    beschreibung: tr("Schrägt gewählte Kanten am Kontrollkäfig sauber ab"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let breite = typeof p.breite === "number" ? p.breite : 4;
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Käfigkanten abschrägen"), [
          { id: "breite", name: tr("Breite"), einheit: "mm", wert: breite, min: 0.1, max: 200 },
        ]);
        breite = Number(w.breite ?? breite);
      }

      const kanten = kantenAufloesen(o, p);
      const res = kaefigFase(kaefig, kanten, { breite, symmetrie: ff.symmetrie });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ffNeu.auswahl = res.auswahl;
      ctx.uebernehmen(tr("Käfig-Fase"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 8. freiform.bruecke
  anmelden({
    id: "freiform.bruecke",
    name: tr("Flächen überbrücken"),
    alltag: tr("Durchbruch oder Brücke bilden"),
    symbol: "⫘",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "brücke", "bridge", "durchbruch", "augenhöhle", "visier"],
    beschreibung: tr("Verbindet zwei gegenüberliegende Flächen zu einem Durchbruch oder einer Brücke"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let segmente = typeof p.segmente === "number" ? p.segmente : 1;
      let verdrehung = typeof p.verdrehung === "number" ? p.verdrehung : 0;
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Zwei Flächen überbrücken"), [
          { id: "segmente", name: tr("Segmente"), wert: segmente, min: 1, max: 8, schritt: 1 },
        ]);
        segmente = Math.round(Number(w.segmente ?? segmente));
      }

      let fA = -1;
      let fB = -1;
      if (Array.isArray(p.flaechen) && p.flaechen.length >= 2) {
        fA = Math.trunc(Number(p.flaechen[0]));
        fB = Math.trunc(Number(p.flaechen[1]));
      } else if (p.vonTreffer && p.nachTreffer) {
        fA = kaefigAuswaehlen(kaefig, { art: "flaeche", treffer: p.vonTreffer as Vec3 }).elemente[0] ?? -1;
        fB = kaefigAuswaehlen(kaefig, { art: "flaeche", treffer: p.nachTreffer as Vec3 }).elemente[0] ?? -1;
      } else if (ff.auswahl?.art === "flaeche" && ff.auswahl.elemente.length >= 2) {
        fA = ff.auswahl.elemente[0]!;
        fB = ff.auswahl.elemente[1]!;
      } else {
        // Fallback: +Z und -Z
        fA = kaefigAuswaehlen(kaefig, { art: "flaeche", richtung: "+z" }).elemente[0] ?? 0;
        fB = kaefigAuswaehlen(kaefig, { art: "flaeche", richtung: "-z" }).elemente[0] ?? 1;
      }

      const res = kaefigBruecke(kaefig, fA, fB, { segmente, verdrehung, symmetrie: ff.symmetrie });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ffNeu.auswahl = res.auswahl;
      ctx.uebernehmen(tr("Flächen überbrücken"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 9. freiform.loeschen
  anmelden({
    id: "freiform.loeschen",
    name: tr("Käfig bereinigen"),
    alltag: tr("Loch schließen oder Punkte verschmelzen"),
    symbol: "⌫",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "löschen", "loch", "füllen", "punkte zusammenführen"],
    beschreibung: tr("Entfernt Käfigflächen, schließt offene Löcher oder verschmilzt nahe Punkte"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let aktion = (p.aktion as "flaeche" | "flaecheUndFuellen" | "lochSchliessen" | "punkteVerschmelzen") ?? "lochSchliessen";
      let verschmelzenMm = typeof p.verschmelzenMm === "number" ? p.verschmelzenMm : 1;
      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Käfig-Elemente bereinigen"),
          [{ id: "verschmelzenMm", name: tr("Abstand"), einheit: "mm", wert: verschmelzenMm, min: 0.01, max: 50, ort: "seite" }],
          [
            {
              id: "aktion",
              name: tr("Aktion"),
              optionen: [
                { wert: "lochSchliessen", name: tr("Löcher schließen"), an: aktion === "lochSchliessen" },
                { wert: "flaecheUndFuellen", name: tr("Fläche ersetzen"), an: aktion === "flaecheUndFuellen" },
                { wert: "punkteVerschmelzen", name: tr("Punkte verschmelzen"), an: aktion === "punkteVerschmelzen" },
                { wert: "flaeche", name: tr("Fläche entfernen"), an: aktion === "flaeche" },
              ],
            },
          ],
        );
        aktion = (w.aktion as typeof aktion) ?? aktion;
        verschmelzenMm = Number(w.verschmelzenMm ?? verschmelzenMm);
      }

      const elemente = Array.isArray(p.elemente)
        ? (p.elemente as number[])
        : ff.auswahl?.elemente ?? [];
      const res = kaefigLoeschen(kaefig, aktion, elemente, { verschmelzenMm, symmetrie: ff.symmetrie });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ffNeu.auswahl = undefined;
      ctx.uebernehmen(tr("Käfig bereinigen"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 10. freiform.schaerfe
  anmelden({
    id: "freiform.schaerfe",
    name: tr("Kantenschärfe setzen"),
    alltag: tr("Scharfe Grate oder weiche Kanten einstellen"),
    symbol: "◈",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "schärfe", "crease", "grat", "rüstungskante", "subd"],
    beschreibung: tr("Setzt die Kanten- oder Punktschärfe (0 = weich, 1 = messerscharf) für glatte Unterteilung"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let wert = typeof p.wert === "number" ? p.wert : 0.75;
      const art: "kante" | "punkt" = p.elementArt === "punkt" ? "punkt" : "kante";
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Kantenschärfe einstellen (0–1)"), [
          { id: "wert", name: tr("Schärfe"), wert, min: 0, max: 1, schritt: 0.05 },
        ]);
        wert = Number(w.wert ?? wert);
      }

      const elemente =
        art === "punkt"
          ? (Array.isArray(p.punkte) ? (p.punkte as number[]) : ff.auswahl?.art === "punkt" ? ff.auswahl.elemente : [0])
          : kantenAufloesen(o, p);
      const res = kaefigSchaerfeSetzen(kaefig, { art, elemente, wert, symmetrie: ff.symmetrie });
      const ffNeu = freiformKlonen(ff);
      ffNeu.kaefig = res.kaefig;
      ctx.uebernehmen(tr("Kantenschärfe setzen"), mitFreiformAktualisiert(z, o, ffNeu));
    },
  });

  // 11. freiform.unterteilen
  anmelden({
    id: "freiform.unterteilen",
    name: tr("Glättungsstufe"),
    alltag: tr("Oberfläche glätten oder fest einbacken"),
    symbol: "◎",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "subd", "unterteilen", "glätten", "backen"],
    beschreibung: tr("Ändert die Glättungsstufe (0–4) des Kontrollkäfigs oder bäckt das Ergebnis fest ein"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const { kaefig, ff } = zielKaefigHolen(o);

      let stufe = (typeof p.stufe === "number" ? Math.max(0, Math.min(4, Math.round(p.stufe))) : Math.min(4, ff.subdStufe + 1)) as SubdStufe;
      let backen = Boolean(p.backen);
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Glättungsstufe wählen"), [
          { id: "stufe", name: tr("Stufe"), wert: stufe, min: 0, max: 4, schritt: 1 },
          { id: "backen", name: tr("Fest einbacken (für Pinsel)"), art: "schalter", an: backen, ort: "seite" },
        ]);
        stufe = Math.max(0, Math.min(4, Math.round(Number(w.stufe ?? stufe)))) as SubdStufe;
        backen = Boolean(w.backen);
      }

      const netz = kaefigZuSubdNetz(kaefig, stufe);
      const ffNeu = freiformKlonen(ff);
      ffNeu.subdStufe = backen ? 0 : stufe;
      if (backen) {
        ffNeu.modus = "pinsel";
        ffNeu.kaefig = undefined;
        ffNeu.auswahl = undefined;
      }
      ctx.uebernehmen(backen ? tr("Glättung einbacken") : tr`Glättungsstufe ${stufe}`, mitFreiformAktualisiert(z, o, ffNeu, netz));
    },
  });

  // 12. freiform.verformen (Weicher Zug + Biegen/Verjüngen/Verdrehen)
  anmelden({
    id: "freiform.verformen",
    name: tr("Freiform verformen"),
    alltag: tr("Weich verziehen, biegen, verjüngen oder verdrehen"),
    symbol: "↷",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "verformen", "weicher zug", "biegen", "verjüngen", "verdrehen", "hörner"],
    beschreibung: tr("Verformt Kontrollkäfig oder Freiform-Modell mit Weichem Zug, Biegen, Verjüngen oder Verdrehen"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);
      const ff = o.freiform ? freiformKlonen(o.freiform) : { modus: "pinsel" as const, subdStufe: 0 as const, symmetrie: { ...STANDARD_SYMMETRIE } };

      let art = (p.art as "weicherZug" | "biegen" | "verjuengen" | "verdrehen") ?? "verjuengen";
      let achse = (p.achse as "x" | "y" | "z") ?? "z";
      let winkelGrad = typeof p.winkelGrad === "number" ? p.winkelGrad : 35;
      let faktorEnde = typeof p.faktorEnde === "number" ? p.faktorEnde : 0.35;
      let radius = typeof p.radius === "number" ? p.radius : 30;
      const sym = { ...ff.symmetrie, ...(p.symmetrieX !== undefined && { x: Boolean(p.symmetrieX) }) };

      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Freiform verformen"),
          [
            { id: "winkelGrad", name: tr("Winkel"), einheit: "°", wert: winkelGrad, min: -360, max: 360 },
            { id: "faktorEnde", name: tr("End-Faktor"), wert: faktorEnde, min: 0.05, max: 3, schritt: 0.05, ort: "seite" },
            { id: "radius", name: tr("Einflussradius"), einheit: "mm", wert: radius, min: 1, max: 500, ort: "seite" },
          ],
          [
            {
              id: "art",
              name: tr("Verformung"),
              optionen: [
                { wert: "verjuengen", name: tr("Verjüngen"), an: art === "verjuengen" },
                { wert: "biegen", name: tr("Biegen"), an: art === "biegen" },
                { wert: "verdrehen", name: tr("Verdrehen"), an: art === "verdrehen" },
                { wert: "weicherZug", name: tr("Weicher Zug"), an: art === "weicherZug" },
              ],
            },
            {
              id: "achse",
              name: tr("Achse"),
              optionen: [
                { wert: "z", name: "Z", an: achse === "z" },
                { wert: "y", name: "Y", an: achse === "y" },
                { wert: "x", name: "X", an: achse === "x" },
              ],
            },
          ],
        );
        art = (w.art as typeof art) ?? art;
        achse = (w.achse as typeof achse) ?? achse;
        winkelGrad = Number(w.winkelGrad ?? winkelGrad);
        faktorEnde = Number(w.faktorEnde ?? faktorEnde);
        radius = Number(w.radius ?? radius);
      }

      const zielPos: number[] | Float32Array = ff.kaefig
        ? ff.kaefig.positionen
        : new Float32Array(o.netz.positionen);

      const auswahlPunkte =
        Array.isArray(p.punkte) && p.punkte.length > 0
          ? (p.punkte as number[]).map((x) => Math.trunc(Number(x)))
          : ff.kaefig && ff.auswahl?.art === "punkt" && ff.auswahl.elemente.length > 0
            ? ff.auswahl.elemente
            : undefined;

      if (art === "weicherZug") {
        weicherZugAnwenden(zielPos, {
          anker: (p.anker as Vec3 | undefined) ?? (auswahlPunkte ? undefined : [0, 0, 0]),
          auswahlPunkte,
          versatz: (p.versatz as Vec3 | undefined) ?? [0, 0, 10],
          drehung: p.drehung as { achse: "x" | "y" | "z" | Vec3; winkelGrad: number } | undefined,
          skalierung: p.skalierung as number | Vec3 | undefined,
          radius,
          kurve: (p.kurve as FalloffKurve | undefined) ?? "glatt",
          symmetrie: sym,
        });
      } else {
        deformerAnwenden(zielPos, {
          art,
          achse,
          biegeRichtung: p.biegeRichtung as "x" | "y" | "z" | undefined,
          winkelGrad,
          faktorStart: typeof p.faktorStart === "number" ? p.faktorStart : 1,
          faktorEnde,
          potenz: typeof p.potenz === "number" ? p.potenz : 1,
          bereich: p.bereich as { min: Vec3; max: Vec3 } | undefined,
          auswahlPunkte,
          symmetrie: sym,
        });
      }

      const netzNeu = ff.kaefig
        ? kaefigZuSubdNetz(ff.kaefig, ff.subdStufe)
        : { positionen: zielPos as Float32Array, indizes: o.netz.indizes };
      const hindernisIds = Array.isArray(p.hindernisse) ? (p.hindernisse as string[]) : undefined;
      if (hindernisIds && hindernisIds.length > 0) {
        const hindernisse = hindernisseAufloesen(z, o.id, hindernisIds);
        if (hindernisse.length > 0) {
          const feld = await hindernisFeldBauen(ctx.kern, o.platzierung, hindernisse);
          const pad = typeof p.schutzAbstandMm === "number" ? Math.max(0, p.schutzAbstandMm) : 4;
          feld.punkteFreihaltenLokal(netzNeu.positionen, pad);
          if (ff.kaefig) {
            const kPos = new Float32Array(ff.kaefig.positionen);
            feld.punkteFreihaltenLokal(kPos, pad);
            ff.kaefig.positionen = Array.from(kPos);
          }
        }
      }
      if (ff.gitter) {
        const gNeu = gitterAnlegen(netzNeu.positionen, ff.gitter.aufloesung);
        gitterBasisSetzen(o.id, netzNeu.positionen, gNeu);
        ff.gitter = gNeu;
      }
      ctx.uebernehmen(tr("Freiform verformen"), mitFreiformAktualisiert(z, o, ff, netzNeu));
    },
  });

  // 13. freiform.pinsel
  anmelden({
    id: "freiform.pinsel",
    name: tr("Modellierpinsel"),
    alltag: tr("Mit Pinsel formen"),
    symbol: "✎",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "pinsel", "sculpt", "auftragen", "falte", "abflachen", "aufblasen", "glätten", "ziehen", "haken"],
    beschreibung: tr("Führt eine Pinselbahn (Ziehen, Haken, Auftragen, Falte, Abflachen, Aufblasen, Glätten) auf der Oberfläche aus"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);

      let pinsel = (p.pinsel as PinselArt) ?? "auftragen";
      let radius = typeof p.radius === "number" ? p.radius : 16;
      let staerke = typeof p.staerke === "number" ? p.staerke : 0.5;
      let bahn = Array.isArray(p.bahn) ? (p.bahn as Vec3[]) : [];
      const sym = p.symmetrie
        ? { ...STANDARD_SYMMETRIE, ...(p.symmetrie as Record<string, boolean>) }
        : {
            ...STANDARD_SYMMETRIE,
            x: p.symmetrieX !== undefined ? Boolean(p.symmetrieX) : (o.freiform?.symmetrie.x ?? false),
          };

      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Modellierpinsel einstellen"),
          [
            { id: "radius", name: tr("Radius"), einheit: "mm", wert: radius, min: 1, max: 200 },
            { id: "staerke", name: tr("Stärke"), wert: staerke, min: -1, max: 1, schritt: 0.1 },
          ],
          [
            {
              id: "pinsel",
              name: tr("Pinsel"),
              optionen: PINSEL_ARTEN.map((pa) => ({ wert: pa, name: pa, an: pa === pinsel })),
            },
          ],
        );
        pinsel = (w.pinsel as PinselArt) ?? pinsel;
        radius = Number(w.radius ?? radius);
        staerke = Number(w.staerke ?? staerke);
        if (bahn.length === 0) {
          // Punkt auf der Oberseite der Hüllbox als Standard-Tupfer für interaktive Beispiele
          let maxZ = -Infinity;
          let cx = 0;
          let cy = 0;
          const pos = o.netz.positionen;
          for (let i = 0; i < pos.length; i += 3) {
            if (pos[i + 2]! > maxZ) {
              maxZ = pos[i + 2]!;
              cx = pos[i]!;
              cy = pos[i + 1]!;
            }
          }
          bahn = [[cx, cy, Number.isFinite(maxZ) ? maxZ : 0]];
        }
      }

      const hindernisIds = Array.isArray(p.hindernisse) ? (p.hindernisse as string[]) : undefined;
      const schutzAbstandMm = typeof p.schutzAbstandMm === "number" ? Math.max(0, p.schutzAbstandMm) : 4;
      const hindernisse = hindernisIds && hindernisIds.length > 0 ? hindernisseAufloesen(z, o.id, hindernisIds) : [];
      const feld = hindernisse.length > 0 ? await hindernisFeldBauen(ctx.kern, o.platzierung, hindernisse) : null;
      const punktAnzahl = Math.floor(o.netz.positionen.length / 3);
      const sitzungsMaske =
        p.maske instanceof Float32Array && p.maske.length === punktAnzahl
          ? p.maske
          : ctx.quelle !== "fern" &&
              freiformMaske.peek()?.objektId === o.id &&
              freiformMaske.peek()?.werte.length === punktAnzahl
            ? freiformMaske.peek()!.werte
            : undefined;

      const res = pinselBahnAnwenden(o.netz, bahn, {
        pinsel,
        radius,
        staerke,
        kurve: (p.kurve as FalloffKurve | undefined) ?? "glatt",
        normalenGewicht: typeof p.normalenGewicht === "number" ? p.normalenGewicht : undefined,
        symmetrie: sym,
        spline: Boolean(p.spline),
        abstandFaktor: typeof p.abstandFaktor === "number" ? p.abstandFaktor : undefined,
        aufOberflaecheProjizieren: p.aufOberflaecheProjizieren !== undefined ? Boolean(p.aufOberflaecheProjizieren) : undefined,
        ...(sitzungsMaske && { maske: sitzungsMaske }),
        ...(feld && {
          klemmen: (pos, idx, anz) => {
            feld.punkteFreihaltenLokal(pos, schutzAbstandMm, idx, anz);
          },
        }),
      });

      const ffNeu: FreiformDaten = {
        modus: "pinsel",
        subdStufe: 0,
        symmetrie: sym,
      };
      ctx.uebernehmen(tr("Pinselstrich"), mitFreiformAktualisiert(z, o, ffNeu, res.netz));
    },
  });

  // 14. freiform.neuVernetzen
  anmelden({
    id: "freiform.neuVernetzen",
    name: tr("Freiform neu vernetzen"),
    alltag: tr("Oberfläche gleichmäßig neu aufteilen"),
    symbol: "◫",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "remesh", "neu vernetzen", "gleichmäßig", "sculpt"],
    beschreibung: tr("Erzeugt eine gleichmäßige, wasserdichte Dreiecksaufteilung mit wählbarer Kantenlänge"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);

      let kante = typeof p.zielKantenLaengeMm === "number" ? p.zielKantenLaengeMm : 4;
      let iterationen = typeof p.iterationen === "number" ? p.iterationen : 4;
      const nurNaehte = Boolean(p.nurNaehte);
      const sym = {
        ...STANDARD_SYMMETRIE,
        x: p.symmetrieX !== undefined ? Boolean(p.symmetrieX) : (o.freiform?.symmetrie.x ?? false),
      };

      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Gleichmäßig neu vernetzen"), [
          { id: "zielKantenLaengeMm", name: tr("Kantenlänge"), einheit: "mm", wert: kante, min: 0.5, max: 30 },
          { id: "iterationen", name: tr("Durchläufe"), wert: iterationen, min: 1, max: 8, schritt: 1, ort: "seite" },
        ]);
        kante = Number(w.zielKantenLaengeMm ?? kante);
        iterationen = Math.round(Number(w.iterationen ?? iterationen));
      }

      const netz = nurNaehte
        ? nahtAufbereiten(o.netz, { breiteMm: kante, iterationen, symmetrie: sym })
        : neuVernetzen(o.netz, { zielKantenLaengeMm: kante, iterationen, symmetrie: sym });
      const ffNeu: FreiformDaten = { modus: "pinsel", subdStufe: 0, symmetrie: sym };
      ctx.uebernehmen(nurNaehte ? tr("Nähte glätten") : tr("Freiform neu vernetzen"), mitFreiformAktualisiert(z, o, ffNeu, netz));
    },
  });

  // 15. freiform.vereinfachen
  anmelden({
    id: "freiform.vereinfachen",
    name: tr("Freiform vereinfachen"),
    alltag: tr("Dreieckszahl formtreu verringern"),
    symbol: "▽",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "vereinfachen", "dezimieren", "qem", "kleiner"],
    beschreibung: tr("Verringert die Zahl der Dreiecke ohne sichtbaren Formverlust"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);

      let faktor = typeof p.faktor === "number" ? p.faktor : 0.5;
      let zielDreiecke = typeof p.zielDreiecke === "number" ? p.zielDreiecke : undefined;
      if (!ctx.parameter) {
        const w = await frageWerte(ctx, tr("Freiform vereinfachen"), [
          { id: "faktor", name: tr("Anteil (0,1–0,95)"), wert: faktor, min: 0.05, max: 0.95, schritt: 0.05 },
        ]);
        faktor = Number(w.faktor ?? faktor);
      }

      const netz = vereinfachen(o.netz, { zielDreiecke, faktor, symmetrie: o.freiform?.symmetrie });
      const ffNeu: FreiformDaten = {
        modus: "pinsel",
        subdStufe: 0,
        symmetrie: o.freiform?.symmetrie ? { ...o.freiform.symmetrie } : { ...STANDARD_SYMMETRIE },
      };
      ctx.uebernehmen(tr("Freiform vereinfachen"), mitFreiformAktualisiert(z, o, ffNeu, netz));
    },
  });

  // 16. freiform.boolesch
  anmelden({
    id: "freiform.boolesch",
    name: tr("Freiform verrechnen"),
    alltag: tr("Organische Formen und Teile verrechnen"),
    symbol: "◐",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "boolesch", "verrechnen", "gliederpuppe", "freischneiden"],
    beschreibung: tr("Verrechnet Freiform-Modelle und Körper absturzfrei (inkl. Spielraum-Freischnitt)"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      let art = (p.art as "vereinen" | "abziehen" | "schnitt") ?? "vereinen";
      let spielraumMm = typeof p.spielraumMm === "number" ? p.spielraumMm : 0;
      const nahtGlaettenMm = typeof p.nahtGlaettenMm === "number" ? Math.max(0, p.nahtGlaettenMm) : 0;
      const werkzeugeBehalten = Boolean(p.werkzeugeBehalten);

      const zielId = typeof p.ziel === "string" ? p.ziel : z.auswahl.objekte[0];
      const werkzeugIds: string[] = Array.isArray(p.werkzeuge)
        ? (p.werkzeuge as string[])
        : z.auswahl.objekte.slice(1);

      if (!zielId || werkzeugIds.length === 0) {
        throw new Error(tr("Mindestens zwei Teile wählen – das erste ist das Ziel"));
      }
      const zielObj = z.szene.objekte.get(zielId);
      if (!zielObj || (zielObj.art !== "netz" && zielObj.art !== "koerper")) {
        throw new Error(tr("Ziel muss ein Körper oder Freiform-Objekt sein"));
      }
      const werkzeuge: FormTeil[] = [];
      for (const wid of werkzeugIds) {
        const wo = z.szene.objekte.get(wid);
        if (!wo || (wo.art !== "netz" && wo.art !== "koerper")) {
          throw new Error(tr`Werkzeug ${wid} ist kein Körper und kein Freiform-Objekt`);
        }
        werkzeuge.push(wo);
      }

      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Freiform verrechnen"),
          [{ id: "spielraumMm", name: tr("Spielraum"), einheit: "mm", wert: spielraumMm, min: 0, max: 30, ort: "seite" }],
          [
            {
              id: "art",
              name: tr("Art"),
              optionen: [
                { wert: "vereinen", name: tr("Vereinen"), an: art === "vereinen" },
                { wert: "abziehen", name: tr("Abziehen"), an: art === "abziehen" },
                { wert: "schnitt", name: tr("Schnitt"), an: art === "schnitt" },
              ],
            },
          ],
        );
        art = (w.art as typeof art) ?? art;
        spielraumMm = Number(w.spielraumMm ?? spielraumMm);
      }

      const res = await freiformBooleschRechnen(ctx.kern, zielObj, werkzeuge, {
        art: art === "schnitt" ? "schneiden" : art,
        spielraumMm,
        ...(nahtGlaettenMm > 0 && { nahtGlaettenMm }),
        signal: ctx.signal,
      });

      const neuObj: NetzSzObjekt = {
        id: zielObj.id,
        name: zielObj.name,
        art: "netz",
        netz: res.netz,
        platzierung: zielObj.platzierung,
        sichtbar: true,
        gesperrt: false,
        druckbar: true,
        ...(zielObj.farbe && { farbe: zielObj.farbe }),
        ...(zielObj.gruppe && { gruppe: zielObj.gruppe }),
        freiform: res.freiform,
      };
      const weg = werkzeugeBehalten ? [] : werkzeugIds.filter((id) => id !== zielObj.id);
      let sz = weg.length > 0 ? ohneObjekte(z.szene, weg) : z.szene;
      sz = mitObjekt(sz, neuObj);
      ctx.uebernehmen(tr("Freiform verrechnen"), { szene: sz, auswahl: { objekte: [zielObj.id], teile: [] } });
    },
  });

  // 17. freiform.verdicken
  anmelden({
    id: "freiform.verdicken",
    name: tr("Freiform-Schalendicke"),
    alltag: tr("Dünne Freiform-Schale aufdicken"),
    symbol: "▤",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "aufdicken", "schale", "wasserdicht", "panzerplatte"],
    beschreibung: tr("Gibt einer dünnen Freiform-Schale eine feste Dicke mit 0 offenen Kanten"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);

      let wandMm = typeof p.wandMm === "number" ? p.wandMm : 3;
      let richtung = (p.richtung as "aussen" | "innen" | "mitte") ?? "aussen";
      const reparierenFlag = p.reparieren === true;
      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Schale verdicken"),
          [{ id: "wandMm", name: tr("Wandstärke"), einheit: "mm", wert: wandMm, min: 0.8, max: 30 }],
          [
            {
              id: "richtung",
              name: tr("Richtung"),
              optionen: [
                { wert: "aussen", name: tr("Nach außen"), an: richtung === "aussen" },
                { wert: "innen", name: tr("Nach innen"), an: richtung === "innen" },
              ],
            },
          ],
        );
        wandMm = Number(w.wandMm ?? wandMm);
        richtung = (w.richtung as typeof richtung) ?? richtung;
      }

      const res = freiformVerdickenRechnen(o.netz, { wandMm, richtung, reparieren: reparierenFlag });
      const ffNeu: FreiformDaten = {
        modus: "pinsel",
        subdStufe: 0,
        symmetrie: o.freiform?.symmetrie ? { ...o.freiform.symmetrie } : { ...STANDARD_SYMMETRIE },
      };
      // Kurze Prüfung, damit Ergebnis garantiert gültig ist
      const pr = pruefen(res.netz);
      if (pr.dreiecke === 0) throw new Error(tr("Verdicken ergab ein leeres Ergebnis"));
      ctx.uebernehmen(tr("Freiform-Schalendicke"), mitFreiformAktualisiert(z, o, ffNeu, res.netz));
    },
  });

  // 18. freiform.gitter (Elastisches 3D-Verformungsgitter / Bernstein-FFD)
  anmelden({
    id: "freiform.gitter",
    name: tr("Gummi-Gitter"),
    alltag: tr("Ganzes Teil mit 3D-Gitter frei verformen"),
    symbol: "▦",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "gitter", "lattice", "ffd", "gummigitter", "biegen", "weiten", "verformen"],
    beschreibung: tr("Umhüllt ein beliebiges Modell mit einem 3D-Kontrollgitter für geschmeidige Verformungen ohne Detailverlust"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);

      let aktion = (p.aktion as "anlegen" | "ziehen" | "backen" | "zuruecksetzen" | undefined) ?? "anlegen";
      const aufloesung = (Array.isArray(p.aufloesung) && p.aufloesung.length === 3
        ? [Number(p.aufloesung[0]), Number(p.aufloesung[1]), Number(p.aufloesung[2])]
        : [3, 3, 3]) as [number, number, number];

      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("Gummi-Gitter"),
          [],
          [
            {
              id: "aktion",
              name: tr("Aktion"),
              optionen: [
                { wert: "anlegen", name: tr("Gitter anlegen"), an: aktion === "anlegen" },
                { wert: "backen", name: tr("Einbacken"), an: aktion === "backen" },
                { wert: "zuruecksetzen", name: tr("Zurücksetzen"), an: aktion === "zuruecksetzen" },
              ],
            },
          ],
        );
        aktion = (w.aktion as typeof aktion) ?? aktion;
      }

      const sym = {
        ...(o.freiform?.symmetrie ?? STANDARD_SYMMETRIE),
        ...(p.symmetrieX !== undefined && { x: Boolean(p.symmetrieX) }),
      };
      const ffNeu: FreiformDaten = o.freiform
        ? freiformKlonen(o.freiform)
        : { modus: "gitter", subdStufe: 0, symmetrie: sym };
      ffNeu.symmetrie = sym;

      if (aktion === "anlegen") {
        const g = gitterAnlegen(o.netz.positionen, aufloesung, p.bereich as { min: Vec3; max: Vec3 } | undefined);
        gitterBasisSetzen(o.id, o.netz.positionen, g);
        ffNeu.gitter = g;
        ffNeu.modus = "gitter";
        ctx.uebernehmen(tr("Gummi-Gitter anlegen"), mitFreiformAktualisiert(z, o, ffNeu, o.netz));
        return;
      }

      if (aktion === "backen") {
        delete ffNeu.gitter;
        ffNeu.modus = "pinsel";
        gitterBasisLeeren(o.id);
        ctx.uebernehmen(tr("Gummi-Gitter einbacken"), mitFreiformAktualisiert(z, o, ffNeu, o.netz));
        return;
      }

      if (aktion === "zuruecksetzen") {
        if (!ffNeu.gitter) {
          ctx.uebernehmen(tr("Gummi-Gitter zurücksetzen"), mitFreiformAktualisiert(z, o, ffNeu, o.netz));
          return;
        }
        const basis = gitterBasisHolen(o.id, o.netz.positionen, ffNeu.gitter);
        ffNeu.gitter = {
          ...ffNeu.gitter,
          punkte: gitterRuhePunkte(ffNeu.gitter.aufloesung, ffNeu.gitter.bereich),
          auswahl: [],
        };
        ffNeu.modus = "gitter";
        const netzNeu = { positionen: new Float32Array(basis), indizes: o.netz.indizes };
        ctx.uebernehmen(tr("Gummi-Gitter zurücksetzen"), mitFreiformAktualisiert(z, o, ffNeu, netzNeu));
        return;
      }

      // aktion === "ziehen": Gitterpunkte bewegen/skalieren und Netz aus Basis-Positionen neu auswerten
      let gitter = ffNeu.gitter;
      if (!gitter) {
        gitter = gitterAnlegen(o.netz.positionen, aufloesung, p.bereich as { min: Vec3; max: Vec3 } | undefined);
        gitterBasisSetzen(o.id, o.netz.positionen, gitter);
      }
      const basis = gitterBasisHolen(o.id, o.netz.positionen, gitter);
      const gNeu = gitterVerformen(gitter, {
        punkte: Array.isArray(p.punkte) ? (p.punkte as number[]) : undefined,
        filter: p.filter as GitterFilter | undefined,
        treffer: p.treffer as Vec3 | undefined,
        versatz: p.versatz as Vec3 | undefined,
        skalierung: p.skalierung as number | Vec3 | undefined,
        weicherRadius: typeof p.weicherRadius === "number" ? p.weicherRadius : undefined,
        kurve: p.kurve as FalloffKurve | undefined,
        symmetrie: sym,
      });

      const posNeu = gitterAuswerten(basis, gNeu);
      const hindernisIds = Array.isArray(p.hindernisse) ? (p.hindernisse as string[]) : undefined;
      if (hindernisIds && hindernisIds.length > 0) {
        const hindernisse = hindernisseAufloesen(z, o.id, hindernisIds);
        if (hindernisse.length > 0) {
          const feld = await hindernisFeldBauen(ctx.kern, o.platzierung, hindernisse);
          feld.punkteFreihaltenLokal(posNeu, typeof p.schutzAbstandMm === "number" ? p.schutzAbstandMm : 4);
        }
      }

      ffNeu.gitter = gNeu;
      ffNeu.modus = "gitter";
      ctx.uebernehmen(tr("Gummi-Gitter verformen"), mitFreiformAktualisiert(z, o, ffNeu, { positionen: posNeu, indizes: o.netz.indizes }));
    },
  });

  // 19. freiform.anschmiegen (An Formkern oder Gliederpuppe mit Polster-Abstand anpassen)
  anmelden({
    id: "freiform.anschmiegen",
    name: tr("An Form anschmiegen"),
    alltag: tr("Teil mit Polsterabstand an Form anpassen"),
    symbol: "⌮",
    gruppe: "koerper",
    kategorie: "formen",
    typ: "werkzeug",
    suchbegriffe: ["freiform", "anschmiegen", "shrinkwrap", "anpassen", "formkern", "polster", "gliederpuppe", "rüstung"],
    beschreibung: tr("Passt ein Freiform-Teil elastisch mit Polsterabstand an einen Formkern oder die Gliederpuppe an"),
    ausfuehren: async (ctx) => {
      const p = (ctx.parameter ?? {}) as Record<string, unknown>;
      const z = ctx.zustand();
      const o = zielNetzHolen(z, typeof p.ziel === "string" ? p.ziel : undefined);

      let abstandMm = typeof p.abstandMm === "number" ? p.abstandMm : 4;
      let modus = (p.modus as "schale" | "schutz" | "oberflaeche" | undefined) ?? "schale";
      let staerke = typeof p.staerke === "number" ? p.staerke : 0.85;

      if (!ctx.parameter) {
        const w = await frageWerte(
          ctx,
          tr("An Form anschmiegen"),
          [
            { id: "abstandMm", name: tr("Polster-Abstand"), einheit: "mm", wert: abstandMm, min: 0, max: 30 },
            { id: "staerke", name: tr("Stärke"), wert: staerke, min: 0.1, max: 1, schritt: 0.05, ort: "seite" },
          ],
          [
            {
              id: "modus",
              name: tr("Modus"),
              optionen: [
                { wert: "schale", name: tr("Schale (Dicke erhalten)"), an: modus === "schale" },
                { wert: "schutz", name: tr("Nur freihalten"), an: modus === "schutz" },
                { wert: "oberflaeche", name: tr("Direkt anlegen"), an: modus === "oberflaeche" },
              ],
            },
          ],
        );
        abstandMm = Number(w.abstandMm ?? abstandMm);
        modus = (w.modus as typeof modus) ?? modus;
        staerke = Number(w.staerke ?? staerke);
      }

      const hindernisIds = Array.isArray(p.hindernisse) ? (p.hindernisse as string[]) : undefined;
      const hindernisse = hindernisseAufloesen(z, o.id, hindernisIds);
      if (hindernisse.length === 0) {
        throw new Error(tr("Kein Formkern gewählt – bitte zweites Teil wählen oder Gliederpuppe einfügen"));
      }

      const feld = await hindernisFeldBauen(ctx.kern, o.platzierung, hindernisse);
      const sym = {
        ...(o.freiform?.symmetrie ?? STANDARD_SYMMETRIE),
        ...(p.symmetrieX !== undefined && { x: Boolean(p.symmetrieX) }),
      };
      const res = anFormAnschmiegen(o.netz, feld, {
        abstandMm,
        modus,
        staerke,
        reichweiteMm: typeof p.reichweiteMm === "number" ? p.reichweiteMm : undefined,
        glattStufen: typeof p.glattStufen === "number" ? p.glattStufen : undefined,
        symmetrie: sym,
      });

      const ffNeu: FreiformDaten = {
        modus: "pinsel",
        subdStufe: 0,
        symmetrie: sym,
      };
      gitterBasisLeeren(o.id);
      ctx.uebernehmen(tr("An Form anschmiegen"), mitFreiformAktualisiert(z, o, ffNeu, res.netz));
    },
  });

  // Unused-import guard falls kaefigKlonen / FALLOFF_KURVEN benötigt werden
  void kaefigKlonen;
  void FALLOFF_KURVEN;
}
