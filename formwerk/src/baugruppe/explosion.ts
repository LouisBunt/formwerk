// Verlustfreie Explosionsansicht für Baugruppen (Etappe 5 Voll-CAD).
// Rein, ohne Kern-Abhängigkeit – berechnet aus Hüllen in Basis-Lage kohäsive Versatzvektoren je Baugruppen-Einheit
// (Komponenten-Quellteile und Gruppen bleiben zusammen!) und kompensiert Komponenten-Instanzen exakt
// (M_inst' = T(d_inst) · M_inst_basis · T(-d_komp)), sodass M_inst' · M_quelle' = T(d_inst) · Weltlage_basis.

import type { Explosion, ExplosionEintrag } from "../daten/schema.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { matMal, verschiebung } from "../werkzeuge/mathe.ts";

export interface Huelle3 {
  min: Vec3;
  max: Vec3;
}

export interface ExplosionOptionen {
  art?: Explosion["art"];
  faktor?: number;
  abstand?: number;
  zuruecksetzen?: boolean;
}

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const istBeweglichesTeil = (o: SzObjekt): o is Extract<SzObjekt, { art: "koerper" | "netz" | "instanz" }> =>
  (o.art === "koerper" || o.art === "netz" || o.art === "instanz") && o.sichtbar && !o.gesperrt;

// Stellt eine explodierte Szene auf ihre gespeicherten Basis-Platzierungen zurück (ohne Explosion-Feld,
// es sei denn, einzelne Teile wurden inzwischen gesperrt – deren Basisdaten bleiben bis zum Entsperren erhalten).
export function szeneAufBasis(szene: Szene): Szene {
  if (!szene.explosion) return szene;
  const objekte = new Map(szene.objekte);
  const rest: ExplosionEintrag[] = [];
  for (const e of szene.explosion.eintraege) {
    const o = objekte.get(e.id);
    if (!o) continue;
    if (o.gesperrt) {
      rest.push(e);
      continue;
    }
    if (o.art === "koerper" || o.art === "netz" || o.art === "instanz") {
      objekte.set(e.id, Object.freeze({ ...o, platzierung: [...e.basis] as Matrix4 }));
    }
  }
  return {
    ...szene,
    objekte,
    explosion: rest.length ? { ...szene.explosion, faktor: 0, eintraege: rest } : undefined,
  };
}

// Wendet eine gegebene Explosion (mit faktor > 0) exakt und komponenten-kompensiert auf alle Einträge an.
function eintraegeAnwenden(szene: Szene, exp: Explosion): Szene {
  const eintragMap = new Map(exp.eintraege.map((e) => [e.id, e]));
  // Versatz je Komponente (aus ihren Quell-Objekten, die gemeinsam um denselben Vektor verschoben wurden)
  const kompVersatz = new Map<string, Vec3>();
  for (const k of szene.komponenten) {
    for (const id of k.objekte) {
      const e = eintragMap.get(id);
      if (e) {
        kompVersatz.set(k.id, [e.versatz[0] * exp.faktor, e.versatz[1] * exp.faktor, e.versatz[2] * exp.faktor]);
        break;
      }
    }
  }

  // Verschachtelte Komponenten: effektive Weltverschiebung der Quell-Blätter einer Komponente (mit Zyklusschutz)
  const kompGesamt = (kompId: string, gesehen = new Set<string>()): Vec3 => {
    if (gesehen.has(kompId)) return [0, 0, 0];
    const direkt = kompVersatz.get(kompId);
    if (direkt) return direkt;
    return [0, 0, 0];
  };

  const objekte = new Map(szene.objekte);
  for (const e of exp.eintraege) {
    const o = objekte.get(e.id);
    if (!o || o.gesperrt) continue;
    const d: Vec3 = [e.versatz[0] * exp.faktor, e.versatz[1] * exp.faktor, e.versatz[2] * exp.faktor];
    if (o.art === "koerper" || o.art === "netz") {
      const m = matMal(verschiebung(d), e.basis);
      objekte.set(e.id, Object.freeze({ ...o, platzierung: m }));
    } else if (o.art === "instanz") {
      const dk = kompGesamt(o.komponente);
      const komp = dk[0] !== 0 || dk[1] !== 0 || dk[2] !== 0 ? matMal(e.basis, verschiebung([-dk[0], -dk[1], -dk[2]])) : e.basis;
      const m = matMal(verschiebung(d), komp);
      objekte.set(e.id, Object.freeze({ ...o, platzierung: m }));
    }
  }
  return { ...szene, objekte, explosion: exp };
}

// Berechnet und wendet eine Explosionsansicht an (faktor = 0 oder zuruecksetzen = true baut wieder zusammen).
export function explosionAnwenden(szene: Szene, huellen: ReadonlyMap<string, Huelle3>, opts: ExplosionOptionen): Szene {
  if (opts.zuruecksetzen === true || opts.faktor === 0) return szeneAufBasis(szene);
  const faktor = opts.faktor ?? szene.explosion?.faktor ?? 1;
  if (!Number.isFinite(faktor) || faktor < 0 || faktor > 10) {
    throw fehler(tr("Explosionsfaktor muss zwischen 0 und 10 liegen"));
  }
  const zielArt = opts.art ?? szene.explosion?.art ?? "radial";

  // Schneller Pfad (Live-Schieberegler): gleiche Art & kein neuer Abstand → gespeicherte Versätze direkt skalieren!
  if (szene.explosion && szene.explosion.art === zielArt && opts.abstand === undefined) {
    const neuExp: Explosion = { ...szene.explosion, faktor };
    return eintraegeAnwenden(szene, neuExp);
  }

  // Basis-Szene wiederherstellen und Einheiten bilden
  const basisSzene = szeneAufBasis(szene);
  const teile = [...basisSzene.objekte.values()].filter(istBeweglichesTeil);

  // Zuordnung: Quell-Objekt einer Komponente → gemeinsame Komponenten-Einheit (damit mehrteilige Komponenten zusammenbleiben)
  const kompVonObj = new Map<string, string>();
  for (const k of basisSzene.komponenten) {
    for (const id of k.objekte) {
      if (!kompVonObj.has(id)) kompVonObj.set(id, k.id);
    }
  }

  interface Einheit {
    schluessel: string;
    objekte: Extract<SzObjekt, { art: "koerper" | "netz" | "instanz" }>[];
    min: Vec3;
    max: Vec3;
    mitte: Vec3;
  }
  const einheitenMap = new Map<string, Einheit>();
  for (const o of teile) {
    const h = huellen.get(o.id);
    if (!h) continue;
    const kompId = kompVonObj.get(o.id);
    const schluessel = kompId ? `komp:${kompId}` : o.gruppe ? `grp:${o.gruppe}` : `obj:${o.id}`;
    const vorhanden = einheitenMap.get(schluessel);
    if (vorhanden) {
      vorhanden.objekte.push(o);
      for (let a = 0; a < 3; a++) {
        vorhanden.min[a] = Math.min(vorhanden.min[a], h.min[a]);
        vorhanden.max[a] = Math.max(vorhanden.max[a], h.max[a]);
      }
    } else {
      einheitenMap.set(schluessel, {
        schluessel,
        objekte: [o],
        min: [...h.min] as Vec3,
        max: [...h.max] as Vec3,
        mitte: [0, 0, 0],
      });
    }
  }

  const einheiten = [...einheitenMap.values()];
  if (einheiten.length < 2) {
    throw fehler(tr("Für eine Explosionsansicht werden mindestens zwei Teile benötigt"));
  }

  const gesMin: Vec3 = [Infinity, Infinity, Infinity];
  const gesMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const e of einheiten) {
    e.mitte = [(e.min[0] + e.max[0]) / 2, (e.min[1] + e.max[1]) / 2, (e.min[2] + e.max[2]) / 2];
    for (let a = 0; a < 3; a++) {
      gesMin[a] = Math.min(gesMin[a], e.min[a]);
      gesMax[a] = Math.max(gesMax[a], e.max[a]);
    }
  }
  const mitte: Vec3 = [(gesMin[0] + gesMax[0]) / 2, (gesMin[1] + gesMax[1]) / 2, (gesMin[2] + gesMax[2]) / 2];
  const spanne: Vec3 = [gesMax[0] - gesMin[0], gesMax[1] - gesMin[1], gesMax[2] - gesMin[2]];
  const diag = Math.hypot(spanne[0], spanne[1], spanne[2]);
  const radius = Math.max(20, 0.5 * diag);

  const versatzJeEinheit = new Map<string, Vec3>();
  if (zielArt === "stapel") {
    const sortiert = [...einheiten].sort((a, b) => a.mitte[2] - b.mitte[2]);
    const raenge: Einheit[][] = [];
    for (const e of sortiert) {
      const letzte = raenge[raenge.length - 1];
      if (letzte && Math.abs(e.mitte[2] - letzte[0].mitte[2]) < 2) letzte.push(e);
      else raenge.push([e]);
    }
    const rMid = (raenge.length - 1) / 2;
    const schritt = opts.abstand ?? Math.max(25, 0.35 * Math.max(20, spanne[2]));
    raenge.forEach((gruppe, idx) => {
      const dz = (idx - rMid) * schritt;
      for (const e of gruppe) versatzJeEinheit.set(e.schluessel, [0, 0, dz]);
    });
  } else if (zielArt === "radial") {
    const skal = opts.abstand !== undefined ? opts.abstand / radius : 0.75;
    for (const e of einheiten) {
      const vx = e.mitte[0] - mitte[0];
      const vy = e.mitte[1] - mitte[1];
      const vz = e.mitte[2] - mitte[2];
      const l = Math.hypot(vx, vy, vz);
      versatzJeEinheit.set(e.schluessel, l < 1e-3 ? [0, 0, 0] : [vx * skal, vy * skal, vz * skal]);
    }
  } else {
    const achse = zielArt === "x" ? 0 : zielArt === "y" ? 1 : 2;
    const halb = Math.max(20, 0.5 * spanne[achse]);
    const skal = opts.abstand !== undefined ? opts.abstand / halb : 0.9;
    for (const e of einheiten) {
      const d = (e.mitte[achse] - mitte[achse]) * skal;
      const v: Vec3 = [0, 0, 0];
      v[achse] = d;
      versatzJeEinheit.set(e.schluessel, v);
    }
  }

  const eintraege: ExplosionEintrag[] = [];
  const eingetragen = new Set<string>();
  for (const e of einheiten) {
    const v = versatzJeEinheit.get(e.schluessel) ?? ([0, 0, 0] as Vec3);
    for (const o of e.objekte) {
      eingetragen.add(o.id);
      eintraege.push({
        id: o.id,
        basis: [...o.platzierung] as Matrix4,
        ursprung: [...e.mitte] as Vec3,
        versatz: [...v] as Vec3,
      });
    }
    // Gemischte Sichtbarkeit in einer Komponente: ausgeblendete (ungesperrte) Quellteile derselben Komponente
    // ziehen mit demselben Versatz mit, damit Instanz-Kompensation für alle Blätter der Komponente stimmt.
    if (e.schluessel.startsWith("komp:")) {
      const kompId = e.schluessel.slice(5);
      const komp = basisSzene.komponenten.find((x) => x.id === kompId);
      for (const id of komp?.objekte ?? []) {
        if (eingetragen.has(id)) continue;
        const o = basisSzene.objekte.get(id);
        if (!o || o.gesperrt || (o.art !== "koerper" && o.art !== "netz" && o.art !== "instanz")) continue;
        eingetragen.add(o.id);
        eintraege.push({
          id: o.id,
          basis: [...o.platzierung] as Matrix4,
          ursprung: [...e.mitte] as Vec3,
          versatz: [...v] as Vec3,
        });
      }
    }
  }
  const exp: Explosion = { art: zielArt, faktor, mitte, eintraege };
  return eintraegeAnwenden(basisSzene, exp);
}
