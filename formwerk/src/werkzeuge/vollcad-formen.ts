// Voll-CAD 3D-Werkzeuge (Etappe 1e):
// - koerper.gewinde: echte helikale 3D-ISO-60°-Gewinde (Außen- & Innengewinde, M3..M30 oder frei, Spiel & Linksgewinde)
// - koerper.rippe:   Verstärkungsrippe / Steg entlang einer Linie oder zweier Punkte, optional direkt mit Zielkörper vereint

import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import type { Ebene, Handle, Vec3 } from "../kern2/protokoll.ts";
import { punktLage } from "../skizze/skizze.ts";
import { tr } from "../sprache/sprache.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
import { schriftOeffnen } from "../text/schriften.ts";
import { schriftFinden, standardSchrift } from "../text/text.ts";
import { textKontur } from "../text/textkontur.ts";
import { anwenden, EINS, invers, richtungAnwenden } from "./mathe.ts";

function nummeriert(szene: Szene, basis: string): string {
  const namen = new Set([...szene.objekte.values()].map((o) => o.name));
  if (!namen.has(basis)) return basis;
  let n = 2;
  while (namen.has(`${basis} ${n}`)) n++;
  return `${basis} ${n}`;
}

function ebenenPunktWelt(e: Ebene, uv: readonly [number, number]): Vec3 {
  const y = kreuz(e.normale, e.xRichtung);
  return [
    e.ursprung[0] + uv[0] * e.xRichtung[0] + uv[1] * y[0],
    e.ursprung[1] + uv[0] * e.xRichtung[1] + uv[1] * y[1],
    e.ursprung[2] + uv[0] * e.xRichtung[2] + uv[1] * y[2],
  ];
}

export const GEWINDE_ID = "koerper.gewinde";
export const RIPPE_ID = "koerper.rippe";
export const FLAECHE_ENTFERNEN_ID = "bearbeiten.flaecheEntfernen";
export const RUNDUNG_AENDERN_ID = "bearbeiten.rundungAendern";
export const FLAECHE_TEILEN_ID = "bearbeiten.flaecheTeilen";
export const VERDICKEN_ID = "bearbeiten.verdicken";
export const ELLIPSE_ID = "kurven.ellipse";
export const SPLINE_ID = "kurven.spline";
export const HELIX_ID = "kurven.helix";
export const AUFWICKELN_ID = "koerper.aufwickeln";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export const ISO_GEWINDE: Readonly<Record<string, { d: number; p: number }>> = {
  M3: { d: 3, p: 0.5 },
  M4: { d: 4, p: 0.7 },
  M5: { d: 5, p: 0.8 },
  M6: { d: 6, p: 1.0 },
  M8: { d: 8, p: 1.25 },
  M10: { d: 10, p: 1.5 },
  M12: { d: 12, p: 1.75 },
  M16: { d: 16, p: 2.0 },
  M20: { d: 20, p: 2.5 },
  M24: { d: 24, p: 3.0 },
  M30: { d: 30, p: 3.5 },
};

function norm3(v: Vec3): Vec3 | null {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : null;
}
const kreuz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function standardSteigung(d: number): number {
  let beste = ISO_GEWINDE.M8;
  let dist = Infinity;
  for (const g of Object.values(ISO_GEWINDE)) {
    const dd = Math.abs(g.d - d);
    if (dd < dist) {
      dist = dd;
      beste = g;
    }
  }
  return dist < 0.6 ? beste.p : Math.max(0.4, Math.min(4, Math.round(d * 0.15 * 20) / 20));
}

// ── Befehl: Echtes 3D-Gewinde (koerper.gewinde) ──────────────────────────────────────────────────────────
async function gewindeBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as
    | {
        art?: "aussen" | "innen";
        groesse?: string;
        durchmesser?: number;
        steigung?: number;
        laenge?: number;
        spiel?: number;
        links?: boolean;
        basis?: Vec3;
        achse?: Vec3;
        ziel?: string;
      }
    | undefined;

  let art: "aussen" | "innen" = par?.art === "innen" ? "innen" : "aussen";
  let groesse = par?.groesse && ISO_GEWINDE[par.groesse.toUpperCase()] ? par.groesse.toUpperCase() : "M8";
  let durchmesser = par?.durchmesser ?? ISO_GEWINDE[groesse].d;
  let steigung = par?.steigung ?? (par?.durchmesser !== undefined ? standardSteigung(par.durchmesser) : ISO_GEWINDE[groesse].p);
  let laenge = par?.laenge ?? 12;
  let spiel = par?.spiel ?? 0;
  let links = par?.links === true;
  let basis: Vec3 = par?.basis ? [...par.basis] : [0, 0, 0];
  let achse: Vec3 = par?.achse ? [...par.achse] : [0, 0, 1];

  // Zielkörper auflösen (Parameter `ziel` oder ausgewählter Körper)
  const zielObj = (() => {
    if (par?.ziel) {
      const o = z.szene.objekte.get(par.ziel);
      if (o?.art === "koerper") return o;
    }
    const fTeil = z.auswahl.teile.find((t) => t.art === "flaeche");
    if (fTeil) {
      const o = z.szene.objekte.get(fTeil.objekt);
      if (o?.art === "koerper") return o;
    }
    if (art === "innen" && z.auswahl.objekte.length === 1) {
      const o = z.szene.objekte.get(z.auswahl.objekte[0]);
      if (o?.art === "koerper") return o;
    }
    return null;
  })();

  if (k.quelle === "nutzer" && !par) {
    let punktGesetzt = !!zielObj;
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "art",
          name: tr("Art"),
          taste: "a",
          optionen: [
            { wert: "aussen", name: tr("Außengewinde"), an: art === "aussen" },
            { wert: "innen", name: tr("Innengewinde"), an: art === "innen" },
          ],
        },
        {
          id: "groesse",
          name: tr("Größe"),
          taste: "g",
          kompakt: true,
          optionen: Object.keys(ISO_GEWINDE).map((g) => ({ wert: g, name: g, an: groesse === g })),
        },
        {
          id: "richtung",
          name: tr("Drehsinn"),
          taste: "d",
          optionen: [
            { wert: "rechts", name: tr("Rechts"), an: !links },
            { wert: "links", name: tr("Links"), an: links },
          ],
        },
      ];
      const r = await k.frage({
        hinweis: punktGesetzt
          ? tr("3D-Gewinde – Länge und Spiel eingeben, Enter erzeugt")
          : tr("3D-Gewinde – Startpunkt klicken oder Enter für Ursprung"),
        punkt: !punktGesetzt,
        felder: [
          { name: tr("Länge"), wert: laenge, einheit: "mm", min: steigung, max: 500 },
          { name: tr("Spiel"), wert: spiel, einheit: "mm", min: -0.5, max: 1.5 },
        ],
        gruppen,
        fertigErlaubt: true,
      });
      if (r.art === "wahl") {
        if (r.gruppe === "art") art = r.wert === "innen" ? "innen" : "aussen";
        if (r.gruppe === "groesse" && ISO_GEWINDE[r.wert]) {
          groesse = r.wert;
          durchmesser = ISO_GEWINDE[groesse].d;
          steigung = ISO_GEWINDE[groesse].p;
        }
        if (r.gruppe === "richtung") links = r.wert === "links";
        continue;
      }
      if (r.art === "punkt") {
        basis = [...r.punkt.p];
        punktGesetzt = true;
        continue;
      }
      if (r.art === "werte") {
        if (r.werte[0] !== undefined) laenge = r.werte[0];
        if (r.werte[1] !== undefined) spiel = r.werte[1];
        break;
      }
      if (r.art === "fertig") break;
    }
  }

  // Bei einem Zielkörper Welt-Basis & -Achse in das lokale Koordinatensystem des Zielkörpers umrechnen
  const invZiel = zielObj ? invers(zielObj.platzierung) : null;
  const gewBasis = invZiel ? anwenden(invZiel, basis) : basis;
  const gewAchse = invZiel ? richtungAnwenden(invZiel, achse) : achse;

  const erg = await k.kern.anfrage(
    "gewinde",
    {
      art,
      basis: gewBasis,
      achse: gewAchse,
      durchmesser,
      steigung,
      laenge,
      spiel,
      links,
      ...(zielObj ? { koerper: zielObj.handle } : {}),
    },
    { signal: k.signal },
  );

  if (zielObj) {
    const neuObj: SzObjekt = { ...zielObj, handle: erg.koerper, erzeuger: undefined };
    const szene = mitObjekt(z.szene, neuObj);
    k.uebernehmen(tr`3D-Gewinde M${durchmesser}×${steigung}`, { szene, auswahl: { objekte: [zielObj.id], teile: [] } });
    meldung.value = { text: tr`3D-Gewinde (${art === "aussen" ? tr("außen") : tr("innen")}) M${durchmesser}×${steigung} auf „${zielObj.name}“ angewendet`, art: "info" };
    return;
  }

  const id = neueId("o");
  const name = nummeriert(z.szene, tr`Gewinde M${durchmesser}`);
  const obj: SzObjekt = {
    id,
    name,
    art: "koerper",
    handle: erg.koerper,
    platzierung: [...EINS],
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
  };
  const szene = mitObjekt(z.szene, obj);
  k.uebernehmen(tr`3D-Gewinde M${durchmesser}×${steigung}`, { szene, auswahl: { objekte: [id], teile: [] } });
  meldung.value = { text: tr`3D-Gewinde M${durchmesser}×${steigung} × ${laenge} mm erzeugt`, art: "info" };
}

// ── Befehl: Rippe / Steg (koerper.rippe) ─────────────────────────────────────────────────────────────────
async function rippeBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as
    | {
        start?: Vec3;
        ende?: Vec3;
        dicke?: number;
        hoehe?: number;
        richtung?: Vec3;
        lage?: "mittig" | "links" | "rechts";
        ziel?: string;
      }
    | undefined;

  let start: Vec3 | null = par?.start ? [...par.start] : null;
  let ende: Vec3 | null = par?.ende ? [...par.ende] : null;
  let dicke = par?.dicke ?? 3;
  let hoehe = par?.hoehe ?? 15;
  let richtung: Vec3 = par?.richtung ? [...par.richtung] : [0, 0, 1];
  let lage: "mittig" | "links" | "rechts" = par?.lage === "links" || par?.lage === "rechts" ? par.lage : "mittig";

  // Aus gewählter Skizzenlinie übernehmen, falls start/ende nicht vorgegeben
  if (!start || !ende) {
    const elTeil = z.auswahl.teile.find((t) => t.art === "element");
    if (elTeil) {
      const sk = z.szene.objekte.get(elTeil.objekt);
      if (sk?.art === "skizze") {
        const el = sk.modell.elemente.find((e) => e.n === elTeil.tag && e.art === "linie");
        if (el) {
          start = ebenenPunktWelt(sk.ebene, punktLage(sk.modell, el.p[0]));
          ende = ebenenPunktWelt(sk.ebene, punktLage(sk.modell, el.p[1]));
          richtung = [...sk.ebene.normale];
        }
      }
    }
  }

  const zielObj = (() => {
    if (par?.ziel) {
      const o = z.szene.objekte.get(par.ziel);
      if (o?.art === "koerper") return o;
    }
    const gew = z.auswahl.objekte.map((id) => z.szene.objekte.get(id)).find((o): o is Extract<SzObjekt, { art: "koerper" }> => o?.art === "koerper");
    return gew ?? null;
  })();

  if (k.quelle === "nutzer" && (!start || !ende || !par)) {
    const gruppen = (): WahlGruppe[] => [
      {
        id: "lage",
        name: tr("Lage"),
        taste: "l",
        optionen: [
          { wert: "mittig", name: tr("Mittig"), an: lage === "mittig" },
          { wert: "links", name: tr("Links"), an: lage === "links" },
          { wert: "rechts", name: tr("Rechts"), an: lage === "rechts" },
        ],
      },
    ];
    while (!start) {
      const r = await k.frage({ hinweis: tr("Rippe – Startpunkt wählen"), punkt: true, felder: [], gruppen: gruppen(), fertigErlaubt: false });
      if (r.art === "wahl" && (r.wert === "mittig" || r.wert === "links" || r.wert === "rechts")) { lage = r.wert; continue; }
      if (r.art === "punkt") start = [...r.punkt.p];
    }
    while (!ende) {
      const r = await k.frage({ hinweis: tr("Rippe – Endpunkt wählen"), punkt: true, felder: [], gruppen: gruppen(), fertigErlaubt: false });
      if (r.art === "wahl" && (r.wert === "mittig" || r.wert === "links" || r.wert === "rechts")) { lage = r.wert; continue; }
      if (r.art === "punkt") ende = [...r.punkt.p];
    }
    for (;;) {
      const r = await k.frage({
        hinweis: tr("Rippe – Dicke und Höhe eingeben"),
        punkt: false,
        felder: [
          { name: tr("Dicke"), wert: dicke, einheit: "mm", min: 0.2, max: 200 },
          { name: tr("Höhe"), wert: hoehe, einheit: "mm", min: 0.2, max: 500 },
        ],
        gruppen: gruppen(),
        fertigErlaubt: true,
      });
      if (r.art === "wahl" && (r.wert === "mittig" || r.wert === "links" || r.wert === "rechts")) { lage = r.wert; continue; }
      if (r.art === "werte") {
        if (r.werte[0] !== undefined) dicke = r.werte[0];
        if (r.werte[1] !== undefined) hoehe = r.werte[1];
        break;
      }
      if (r.art === "fertig") break;
    }
  }

  if (!start || !ende) throw fehler(tr("Start- und Endpunkt der Rippe erforderlich"));
  if (!(dicke > 0.05) || !(hoehe > 0.05)) throw fehler(tr("Dicke und Höhe der Rippe müssen positiv sein"));

  // Bei einem Zielkörper Welt-Punkte & -Richtung in das lokale Koordinatensystem des Zielkörpers umrechnen
  const invZiel = zielObj ? invers(zielObj.platzierung) : null;
  const sPunkt = invZiel ? anwenden(invZiel, start) : start;
  const ePunkt = invZiel ? anwenden(invZiel, ende) : ende;
  const rVek = invZiel ? richtungAnwenden(invZiel, richtung) : richtung;

  const n = norm3(rVek);
  if (!n) throw fehler(tr("Richtung der Rippe darf nicht 0 sein"));
  const dir = norm3([ePunkt[0] - sPunkt[0], ePunkt[1] - sPunkt[1], ePunkt[2] - sPunkt[2]]);
  if (!dir) throw fehler(tr("Start- und Endpunkt der Rippe dürfen nicht identisch sein"));
  const quer = norm3(kreuz(n, dir));
  if (!quer) throw fehler(tr("Rippenlinie darf nicht parallel zur Extrusionsrichtung liegen"));

  const linksOff = lage === "mittig" ? dicke / 2 : lage === "links" ? dicke : 0;
  const rechtsOff = lage === "mittig" ? -dicke / 2 : lage === "rechts" ? -dicke : 0;
  const add = (p: Vec3, s: number): Vec3 => [p[0] + quer[0] * s, p[1] + quer[1] * s, p[2] + quer[2] * s];
  const skalar = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const schraeg = Math.abs(skalar(dir, n)) > 1e-5;

  let ecken: Vec3[];
  let ebene: Ebene;
  let extrHoehe: number;
  let extrRichtung: Vec3;
  if (schraeg) {
    // Schräge Dreiecks-Stützrippe (Gusset): rechtwinkliges Dreieck in der Seitenebene entlang `quer` aufdicken
    const sProj = skalar(sPunkt, n);
    const eProj = skalar(ePunkt, n);
    const diff = eProj - sProj;
    const eckPunkt: Vec3 =
      diff > 0
        ? [sPunkt[0] + n[0] * diff, sPunkt[1] + n[1] * diff, sPunkt[2] + n[2] * diff]
        : [ePunkt[0] - n[0] * diff, ePunkt[1] - n[1] * diff, ePunkt[2] - n[2] * diff];
    const xInEbene = norm3(kreuz(quer, n))!;
    ecken = [add(sPunkt, rechtsOff), add(ePunkt, rechtsOff), add(eckPunkt, rechtsOff)];
    ebene = { ursprung: add(sPunkt, rechtsOff), normale: quer, xRichtung: xInEbene };
    extrHoehe = linksOff - rechtsOff;
    extrRichtung = quer;
  } else {
    ecken = [add(sPunkt, rechtsOff), add(ePunkt, rechtsOff), add(ePunkt, linksOff), add(sPunkt, linksOff)];
    ebene = { ursprung: sPunkt, normale: n, xRichtung: dir };
    extrHoehe = hoehe;
    extrRichtung = n;
  }

  const tempHandles: Handle[] = [];
  try {
    const kurve = (await k.kern.anfrage("kurve", { def: { art: "polylinie", punkte: ecken, geschlossen: true } }, { signal: k.signal })).kurve;
    tempHandles.push(kurve);
    const regs = (await k.kern.anfrage("regionen", { ebene, kurven: [kurve] }, { signal: k.signal })).regionen;
    if (!regs.length) throw fehler(tr("Rippenprofil konnte nicht geschlossen werden"));
    tempHandles.push(...regs);
    const extr = await k.kern.anfrage("hochziehen", { profil: regs[0], hoehe: extrHoehe, richtung: extrRichtung }, { signal: k.signal });

    if (zielObj) {
      tempHandles.push(extr.koerper);
      const vereint = await k.kern.anfrage("boolean", { art: "vereinen", ziel: zielObj.handle, werkzeuge: [extr.koerper] }, { signal: k.signal });
      const neuObj: SzObjekt = { ...zielObj, handle: vereint.koerper, erzeuger: undefined };
      k.uebernehmen(tr`Rippe (${dicke}×${hoehe} mm)`, { szene: mitObjekt(z.szene, neuObj), auswahl: { objekte: [zielObj.id], teile: [] } });
      meldung.value = { text: tr`Rippe (${dicke}×${hoehe} mm) mit „${zielObj.name}“ vereint`, art: "info" };
      return;
    }

    const id = neueId("o");
    const name = nummeriert(z.szene, tr("Rippe"));
    const obj: SzObjekt = {
      id,
      name,
      art: "koerper",
      handle: extr.koerper,
      platzierung: [...EINS],
      sichtbar: true,
      gesperrt: false,
      druckbar: true,
      flaechenFarben: [],
    };
    k.uebernehmen(tr`Rippe (${dicke}×${hoehe} mm)`, { szene: mitObjekt(z.szene, obj), auswahl: { objekte: [id], teile: [] } });
    meldung.value = { text: tr`Rippe (${dicke}×${hoehe} mm) erzeugt`, art: "info" };
  } finally {
    if (tempHandles.length) await k.kern.anfrage("freigeben", { handles: tempHandles }).catch(() => {});
  }
}

// ── Befehl: Fläche entfernen / Direkt-Heilen (bearbeiten.flaecheEntfernen) ───────────────────────────────
function zielUndFlaechenAufloesen(
  z: ReturnType<Kontext["zustand"]>,
  par: { ziel?: string; flaechen?: number[] } | undefined,
): { obj: Extract<SzObjekt, { art: "koerper" }>; tags: number[] } {
  const fTeile = z.auswahl.teile.filter((t) => t.art === "flaeche");
  const objId = par?.ziel ?? fTeile[0]?.objekt ?? z.auswahl.objekte[0];
  if (!objId) throw fehler(tr("Wähle zuerst einen Körper oder eine Fläche aus."));
  const obj = z.szene.objekte.get(objId);
  if (!obj || obj.art !== "koerper") throw fehler(tr("Die Auswahl enthält keinen Volumenkörper."));
  const tags =
    par?.flaechen && par.flaechen.length > 0
      ? [...new Set(par.flaechen)]
      : [...new Set(fTeile.filter((t) => t.objekt === obj.id).map((t) => t.tag))];
  return { obj, tags };
}

async function flaecheEntfernenBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { ziel?: string; flaechen?: number[] } | undefined;
  const { obj, tags } = zielUndFlaechenAufloesen(z, par);
  if (tags.length === 0) throw fehler(tr("Markiere mindestens eine Fläche (z. B. Bohrung, Rundung oder Fase) zum Entfernen."));

  const erg = await k.kern.anfrage("flaecheEntfernen", { koerper: obj.handle, flaechen: tags }, { signal: k.signal });
  const neuObj: SzObjekt = { ...obj, handle: erg.koerper, erzeuger: undefined };
  k.uebernehmen(tr`Fläche entfernen (${tags.length})`, { szene: mitObjekt(z.szene, neuObj), auswahl: { objekte: [obj.id], teile: [] } });
  meldung.value = { text: tr`${tags.length} Fläche(n) an „${obj.name}“ geheilt`, art: "info" };
}

// ── Befehl: Rundung oder Fase nachträglich direkt ändern (bearbeiten.rundungAendern) ────────────────────
async function rundungAendernBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { ziel?: string; flaechen?: number[]; mass?: number; art?: "rundung" | "fase" } | undefined;
  const { obj, tags } = zielUndFlaechenAufloesen(z, par);
  if (tags.length !== 1) throw fehler(tr("Markiere genau eine Rundungs- oder Fasenfläche zum Ändern."));

  const infoVorher = await k.kern.anfrage("info", { handle: obj.handle }, { signal: k.signal });
  const fAlt = infoVorher.flaechen.find((f) => f.tag === tags[0]);
  if (!fAlt) throw fehler(tr("Die gewählte Fläche existiert am Körper nicht."));

  let art: "rundung" | "fase" = par?.art ?? (fAlt.typ === "zylinder" ? "rundung" : "fase");
  let mass = par?.mass ?? (fAlt.achse?.radius ? Math.max(0.5, Math.round(fAlt.achse.radius * 10) / 10) : 2);

  if (k.quelle === "nutzer" && par?.mass === undefined) {
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "art",
          name: tr("Art"),
          taste: "a",
          optionen: [
            { wert: "rundung", name: tr("Rundung"), an: art === "rundung" },
            { wert: "fase", name: tr("Fase"), an: art === "fase" },
          ],
        },
      ];
      const r = await k.frage({
        hinweis: art === "rundung" ? tr("Neuen Rundungsradius eingeben") : tr("Neue Fasenbreite eingeben"),
        punkt: false,
        felder: [{ name: art === "rundung" ? tr("Radius") : tr("Breite"), wert: mass, einheit: "mm", min: 0.1, max: 500 }],
        gruppen,
        fertigErlaubt: true,
      });
      if (r.art === "wahl" && (r.wert === "rundung" || r.wert === "fase")) {
        art = r.wert;
        continue;
      }
      if (r.art === "werte" && r.werte[0] !== undefined) {
        mass = r.werte[0];
        break;
      }
      if (r.art === "fertig") break;
    }
  }
  if (!Number.isFinite(mass) || mass <= 0.05) throw fehler(tr("Das neue Maß muss größer als 0,05 mm sein."));

  const geheilt = await k.kern.anfrage("flaecheEntfernen", { koerper: obj.handle, flaechen: [fAlt.tag] }, { signal: k.signal });
  try {
    const infoGeheilt = await k.kern.anfrage("info", { handle: geheilt.koerper }, { signal: k.signal });
    // Wiederhergestellte Kante finden: kleinster Abstand ihrer Kantenmitte zur alten Rundungs-/Fasenmitte
    let besteKante: number | null = null;
    let besterAbstand = Infinity;
    for (const e of infoGeheilt.kanten) {
      const d = Math.hypot(e.mitte[0] - fAlt.mitte[0], e.mitte[1] - fAlt.mitte[1], e.mitte[2] - fAlt.mitte[2]);
      if (d < besterAbstand) {
        besterAbstand = d;
        besteKante = e.tag;
      }
    }
    if (besteKante === null) throw fehler(tr("Wiederhergestellte Kante konnte nicht gefunden werden."));

    const neu =
      art === "rundung"
        ? await k.kern.anfrage("rundung", { koerper: geheilt.koerper, kanten: [besteKante], radius: mass }, { signal: k.signal })
        : await k.kern.anfrage("fase", { koerper: geheilt.koerper, kanten: [besteKante], breite: mass }, { signal: k.signal });
    const neuObj: SzObjekt = { ...obj, handle: neu.koerper, erzeuger: undefined };
    k.uebernehmen(art === "rundung" ? tr`Rundung ändern (R ${mass} mm)` : tr`Fase ändern (${mass} mm)`, {
      szene: mitObjekt(z.szene, neuObj),
      auswahl: { objekte: [obj.id], teile: [] },
    });
    meldung.value = {
      text: art === "rundung" ? tr`Rundung an „${obj.name}“ auf R ${mass} mm geändert` : tr`Fase an „${obj.name}“ auf ${mass} mm geändert`,
      art: "info",
    };
  } finally {
    await k.kern.anfrage("freigeben", { handles: [geheilt.koerper] }).catch(() => {});
  }
}

// ── Befehl: Fläche teilen (bearbeiten.flaecheTeilen) ─────────────────────────────────────────────────────
async function flaecheTeilenBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { ziel?: string; flaechen?: number[]; punkt?: Vec3; normale?: Vec3; achse?: "x" | "y" | "z"; position?: number } | undefined;
  const { obj, tags } = zielUndFlaechenAufloesen(z, par);

  let achse: "x" | "y" | "z" = par?.achse ?? "x";
  let punkt: Vec3 | null = par?.punkt ? [...par.punkt] : null;
  let normale: Vec3 | null = par?.normale ? [...par.normale] : null;

  if (!punkt || !normale) {
    const info = await k.kern.anfrage("info", { handle: obj.handle }, { signal: k.signal });
    const mitteLokal: Vec3 = [(info.min[0] + info.max[0]) / 2, (info.min[1] + info.max[1]) / 2, (info.min[2] + info.max[2]) / 2];
    const mitte = anwenden(obj.platzierung, mitteLokal);
    const idx = achse === "x" ? 0 : achse === "y" ? 1 : 2;
    let pos = par?.position ?? mitte[idx];

    if (k.quelle === "nutzer" && !par) {
      for (;;) {
        const gruppen: WahlGruppe[] = [
          {
            id: "achse",
            name: tr("Schnittebene"),
            taste: "a",
            optionen: [
              { wert: "x", name: "X", an: achse === "x" },
              { wert: "y", name: "Y", an: achse === "y" },
              { wert: "z", name: "Z", an: achse === "z" },
            ],
          },
        ];
        const r = await k.frage({
          hinweis: tr("Fläche teilen – Position der Schnittebene"),
          punkt: false,
          felder: [{ name: tr("Position"), wert: Math.round(pos * 100) / 100, einheit: "mm" }],
          gruppen,
          fertigErlaubt: true,
        });
        if (r.art === "wahl" && (r.wert === "x" || r.wert === "y" || r.wert === "z")) {
          achse = r.wert;
          pos = mitte[achse === "x" ? 0 : achse === "y" ? 1 : 2];
          continue;
        }
        if (r.art === "werte" && r.werte[0] !== undefined) {
          pos = r.werte[0];
          break;
        }
        if (r.art === "fertig") break;
      }
    }
    punkt = achse === "x" ? [pos, 0, 0] : achse === "y" ? [0, pos, 0] : [0, 0, pos];
    normale = achse === "x" ? [1, 0, 0] : achse === "y" ? [0, 1, 0] : [0, 0, 1];
  }

  // Welt → Lokal für die Schnittebene
  const inv = invers(obj.platzierung);
  const pLokal = anwenden(inv, punkt);
  const nLokal = norm3(richtungAnwenden(inv, normale));
  if (!nLokal) throw fehler(tr("Normale der Schnittebene darf nicht 0 sein."));

  const erg = await k.kern.anfrage(
    "flaecheTeilen",
    { koerper: obj.handle, ...(tags.length > 0 ? { flaechen: tags } : {}), ebene: { punkt: pLokal, normale: nLokal } },
    { signal: k.signal },
  );
  const neuObj: SzObjekt = { ...obj, handle: erg.koerper, erzeuger: undefined };
  k.uebernehmen(tr("Fläche teilen"), { szene: mitObjekt(z.szene, neuObj), auswahl: { objekte: [obj.id], teile: [] } });
  meldung.value = { text: tr`Fläche an „${obj.name}“ geteilt`, art: "info" };
}

// ── Befehl: Fläche / Schale verdicken (bearbeiten.verdicken) ─────────────────────────────────────────────
async function verdickenBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { ziel?: string; flaechen?: number[]; dicke?: number; richtung?: "aussen" | "innen" | "mitte" } | undefined;
  const fTeile = z.auswahl.teile.filter((t) => t.art === "flaeche");
  const objId = par?.ziel ?? fTeile[0]?.objekt ?? z.auswahl.objekte[0];
  if (!objId) throw fehler(tr("Wähle zuerst einen Körper oder eine Fläche aus."));
  const obj = z.szene.objekte.get(objId);
  if (!obj || (obj.art !== "koerper" && obj.art !== "flaeche")) throw fehler(tr("Die Auswahl enthält keinen Volumenkörper."));
  const tags =
    obj.art === "flaeche"
      ? []
      : par?.flaechen && par.flaechen.length > 0
        ? [...new Set(par.flaechen)]
        : [...new Set(fTeile.filter((t) => t.objekt === obj.id).map((t) => t.tag))];

  let dicke = par?.dicke ?? 2;
  let richtung: "aussen" | "innen" | "mitte" = par?.richtung === "innen" || par?.richtung === "mitte" ? par.richtung : "aussen";

  if (k.quelle === "nutzer" && par?.dicke === undefined) {
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "richtung",
          name: tr("Richtung"),
          taste: "r",
          optionen: [
            { wert: "aussen", name: tr("Außen"), an: richtung === "aussen" },
            { wert: "innen", name: tr("Innen"), an: richtung === "innen" },
            { wert: "mitte", name: tr("Mittig"), an: richtung === "mitte" },
          ],
        },
      ];
      const r = await k.frage({
        hinweis: tr("Fläche verdicken – Wanddicke eingeben"),
        punkt: false,
        felder: [{ name: tr("Dicke"), wert: dicke, einheit: "mm", min: 0.1, max: 500 }],
        gruppen,
        fertigErlaubt: true,
      });
      if (r.art === "wahl" && (r.wert === "aussen" || r.wert === "innen" || r.wert === "mitte")) {
        richtung = r.wert;
        continue;
      }
      if (r.art === "werte" && r.werte[0] !== undefined) {
        dicke = r.werte[0];
        break;
      }
      if (r.art === "fertig") break;
    }
  }
  if (!Number.isFinite(dicke) || dicke <= 1e-4) throw fehler(tr("Wanddicke muss positiv sein."));

  const erg = await k.kern.anfrage(
    "verdicken",
    { koerper: obj.handle, ...(tags.length > 0 ? { flaechen: tags } : {}), dicke, richtung },
    { signal: k.signal },
  );
  const id = neueId("o");
  const name = nummeriert(z.szene, tr`${obj.name} (Verdickt)`);
  const neuObj: SzObjekt = {
    id,
    name,
    art: "koerper",
    handle: erg.koerper,
    platzierung: [...obj.platzierung],
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
  };
  k.uebernehmen(tr`Fläche verdicken (${dicke} mm)`, { szene: mitObjekt(z.szene, neuObj), auswahl: { objekte: [id], teile: [] } });
  meldung.value = { text: tr`Verdickter Körper „${name}“ (${dicke} mm) erzeugt`, art: "info" };
}

// ── Befehl: 2D-Ellipse (kurven.ellipse) ──────────────────────────────────────────────────────────────────
async function ellipseBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { mitte?: Vec3; a?: number; b?: number; winkel?: number; normale?: Vec3; xAchse?: Vec3 } | undefined;
  let mitte: Vec3 = par?.mitte ? [...par.mitte] : [0, 0, 0];
  let a = par?.a ?? 20;
  let b = par?.b ?? 10;
  let winkel = par?.winkel ?? 0;

  if (k.quelle === "nutzer" && !par) {
    const rP = await k.frage({ hinweis: tr("Ellipse – Mittelpunkt setzen (Enter = Ursprung)"), punkt: true, felder: [], fertigErlaubt: true });
    if (rP.art === "punkt") mitte = [...rP.punkt.p];
    const rM = await k.frage({
      hinweis: tr("Ellipse – Halbachsen A und B eingeben"),
      punkt: false,
      felder: [
        { name: tr("Halbachse A"), wert: a, einheit: "mm", min: 0.1, max: 5000 },
        { name: tr("Halbachse B"), wert: b, einheit: "mm", min: 0.1, max: 5000 },
        { name: tr("Winkel"), wert: winkel, einheit: "°", min: -360, max: 360 },
      ],
      fertigErlaubt: true,
    });
    if (rM.art === "werte") {
      if (rM.werte[0] !== undefined) a = rM.werte[0];
      if (rM.werte[1] !== undefined) b = rM.werte[1];
      if (rM.werte[2] !== undefined) winkel = rM.werte[2];
    }
  }
  if (!(a > 0) || !(b > 0)) throw fehler(tr("Beide Halbachsen der Ellipse müssen positiv sein."));

  const normale: Vec3 = norm3(par?.normale ?? [0, 0, 1]) ?? [0, 0, 1];
  const rad = (winkel * Math.PI) / 180;
  const xBasis: Vec3 = norm3(par?.xAchse ?? [Math.cos(rad), Math.sin(rad), 0]) ?? [1, 0, 0];
  const kurveErg = await k.kern.anfrage("kurve", { def: { art: "ellipse", mitte, normale, xAchse: xBasis, a, b } }, { signal: k.signal });
  const ebene: Ebene = { ursprung: mitte, normale, xRichtung: xBasis };
  const regErg = await k.kern.anfrage("regionen", { ebene, kurven: [kurveErg.kurve] }, { signal: k.signal });

  const idK = neueId("k");
  const nameK = nummeriert(z.szene, tr("Ellipse"));
  let szene = mitObjekt(z.szene, {
    id: idK,
    name: nameK,
    art: "kurve",
    handle: kurveErg.kurve,
    ebene,
    platzierung: [...EINS],
    sichtbar: true,
    gesperrt: false,
  });
  const neueIds = [idK];
  for (const rh of regErg.regionen) {
    const idR = neueId("r");
    szene = mitObjekt(szene, {
      id: idR,
      name: nummeriert(szene, tr("Fläche")),
      art: "flaeche",
      handle: rh,
      platzierung: [...EINS],
      sichtbar: true,
      gesperrt: false,
    });
    neueIds.push(idR);
  }
  k.uebernehmen(tr`Ellipse (${a}×${b} mm)`, { szene, auswahl: { objekte: neueIds, teile: [] } });
  meldung.value = { text: tr`Ellipse (${a} × ${b} mm) erzeugt`, art: "info" };
}

// ── Befehl: Freiform-Spline (kurven.spline) ──────────────────────────────────────────────────────────────
async function splineBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { punkte?: Vec3[]; geschlossen?: boolean } | undefined;
  let punkte: Vec3[] = par?.punkte ? par.punkte.map((p) => [...p]) : [];
  let geschlossen = par?.geschlossen === true;

  if (k.quelle === "nutzer" && punkte.length < 2) {
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "geschlossen",
          name: tr("Form"),
          taste: "g",
          optionen: [
            { wert: "offen", name: tr("Offen"), an: !geschlossen },
            { wert: "zu", name: tr("Geschlossen"), an: geschlossen },
          ],
        },
      ];
      const r = await k.frage({
        hinweis: punkte.length < 2 ? tr`Spline – Punkt ${punkte.length + 1} setzen` : tr`Spline – weiteren Punkt setzen oder Enter zum Abschließen (${punkte.length} Punkte)`,
        punkt: true,
        felder: [],
        gruppen,
        fertigErlaubt: punkte.length >= (geschlossen ? 3 : 2),
      });
      if (r.art === "wahl" && (r.wert === "offen" || r.wert === "zu")) {
        geschlossen = r.wert === "zu";
        continue;
      }
      if (r.art === "punkt") {
        punkte.push([...r.punkt.p]);
        continue;
      }
      if (r.art === "fertig") break;
    }
  }
  if (punkte.length < (geschlossen ? 3 : 2))
    throw fehler(geschlossen ? tr("Ein geschlossener Spline braucht mindestens 3 Punkte.") : tr("Ein Spline braucht mindestens 2 Punkte."));

  const kurveErg = await k.kern.anfrage("kurve", { def: { art: "spline", punkte, geschlossen } }, { signal: k.signal });
  const ebenZ = punkte.every((p) => Math.abs(p[2] - punkte[0][2]) < 1e-4);
  const ebene: Ebene = { ursprung: [0, 0, punkte[0][2]], normale: [0, 0, 1], xRichtung: [1, 0, 0] };

  const idK = neueId("k");
  let szene = mitObjekt(z.szene, {
    id: idK,
    name: nummeriert(z.szene, tr("Spline")),
    art: "kurve",
    handle: kurveErg.kurve,
    ...(ebenZ ? { ebene } : {}),
    platzierung: [...EINS],
    sichtbar: true,
    gesperrt: false,
  });
  const neueIds = [idK];
  if (geschlossen && ebenZ) {
    const regErg = await k.kern.anfrage("regionen", { ebene, kurven: [kurveErg.kurve] }, { signal: k.signal }).catch(() => ({ regionen: [] }));
    for (const rh of regErg.regionen) {
      const idR = neueId("r");
      szene = mitObjekt(szene, {
        id: idR,
        name: nummeriert(szene, tr("Fläche")),
        art: "flaeche",
        handle: rh,
        platzierung: [...EINS],
        sichtbar: true,
        gesperrt: false,
      });
      neueIds.push(idR);
    }
  }
  k.uebernehmen(tr`Spline (${punkte.length} Punkte)`, { szene, auswahl: { objekte: neueIds, teile: [] } });
  meldung.value = { text: tr`Spline mit ${punkte.length} Punkten erzeugt`, art: "info" };
}

// ── Befehl: 3D-Helix-Pfad (kurven.helix) ─────────────────────────────────────────────────────────────────
async function helixBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { basis?: Vec3; achse?: Vec3; radius?: number; steigung?: number; windungen?: number; links?: boolean } | undefined;
  let basis: Vec3 = par?.basis ? [...par.basis] : [0, 0, 0];
  const achse: Vec3 = norm3(par?.achse ?? [0, 0, 1]) ?? [0, 0, 1];
  let radius = par?.radius ?? 10;
  let steigung = par?.steigung ?? 5;
  let windungen = par?.windungen ?? 3;
  let links = par?.links === true;

  if (k.quelle === "nutzer" && !par) {
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "drehsinn",
          name: tr("Drehsinn"),
          taste: "d",
          optionen: [
            { wert: "rechts", name: tr("Rechtsgängig"), an: !links },
            { wert: "links", name: tr("Linksgängig"), an: links },
          ],
        },
      ];
      const r = await k.frage({
        hinweis: tr("3D-Helix – Radius, Steigung und Windungen eingeben"),
        punkt: true,
        felder: [
          { name: tr("Radius"), wert: radius, einheit: "mm", min: 0.2, max: 5000 },
          { name: tr("Steigung"), wert: steigung, einheit: "mm", min: 0.1, max: 1000 },
          { name: tr("Windungen"), wert: windungen, min: 0.1, max: 200 },
        ],
        gruppen,
        fertigErlaubt: true,
      });
      if (r.art === "wahl" && (r.wert === "rechts" || r.wert === "links")) {
        links = r.wert === "links";
        continue;
      }
      if (r.art === "punkt") {
        basis = [...r.punkt.p];
        continue;
      }
      if (r.art === "werte") {
        if (r.werte[0] !== undefined) radius = r.werte[0];
        if (r.werte[1] !== undefined) steigung = r.werte[1];
        if (r.werte[2] !== undefined) windungen = r.werte[2];
        break;
      }
      if (r.art === "fertig") break;
    }
  }
  if (!(radius > 0) || !(steigung > 0) || !(windungen > 0))
    throw fehler(tr("Radius, Steigung und Windungen der Helix müssen positiv sein."));

  const kurveErg = await k.kern.anfrage("kurve", { def: { art: "helix", basis, achse, radius, steigung, windungen, links } }, { signal: k.signal });
  const idK = neueId("k");
  const szene = mitObjekt(z.szene, {
    id: idK,
    name: nummeriert(z.szene, tr("3D-Helix")),
    art: "kurve",
    handle: kurveErg.kurve,
    platzierung: [...EINS],
    sichtbar: true,
    gesperrt: false,
  });
  k.uebernehmen(tr`3D-Helix (R${radius}, ${windungen}×)`, { szene, auswahl: { objekte: [idK], teile: [] } });
  meldung.value = { text: tr`3D-Helix (R ${radius} mm, Steigung ${steigung} mm, ${windungen} Windungen) erzeugt`, art: "info" };
}

// ── Befehl: Auf Zylinder wickeln / Gravieren (koerper.aufwickeln) ────────────────────────────────────────
async function aufwickelnBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as
    | {
        ziel?: string;
        flaeche?: number;
        zylinder?: { basis: Vec3; achse: Vec3; xRichtung?: Vec3; radius: number };
        konturen?: [number, number][][];
        text?: string;
        schrift?: string;
        hoehe?: number;
        versatzU?: number;
        versatzV?: number;
        tiefe?: number;
        modus?: "neu" | "vereinen" | "abziehen";
      }
    | undefined;

  // Zielkörper und zylindrische Fläche bestimmen
  const fTeil = z.auswahl.teile.find((t) => t.art === "flaeche");
  const zielId = par?.ziel ?? fTeil?.objekt ?? z.auswahl.objekte[0];
  const zielObjRoh = zielId ? z.szene.objekte.get(zielId) : undefined;
  const zielObj = zielObjRoh?.art === "koerper" ? zielObjRoh : null;

  let zyl = par?.zylinder ? { ...par.zylinder } : null;
  if (!zyl && zielObj) {
    const info = await k.kern.anfrage("info", { handle: zielObj.handle }, { signal: k.signal });
    const fTag = par?.flaeche ?? (fTeil?.objekt === zielObj.id ? fTeil.tag : undefined);
    const zylFace =
      (fTag !== undefined ? info.flaechen.find((f) => f.tag === fTag && f.typ === "zylinder" && f.achse) : undefined) ??
      info.flaechen.find((f) => f.typ === "zylinder" && f.achse);
    if (zylFace?.achse) {
      zyl = { basis: [...zylFace.achse.punkt], achse: [...zylFace.achse.richtung], radius: zylFace.achse.radius };
    }
  }
  if (!zyl) throw fehler(tr("Markiere eine zylindrische Fläche oder gib die Zylinderdaten (basis, achse, radius) an."));

  let text = par?.text ?? "";
  let hoehe = par?.hoehe ?? 8;
  let tiefe = par?.tiefe ?? 1.2;
  let modus: "neu" | "vereinen" | "abziehen" = par?.modus ?? (zielObj ? (tiefe >= 0 ? "vereinen" : "abziehen") : "neu");
  const versatzU = par?.versatzU ?? 0;
  const versatzV = par?.versatzV ?? 0;

  if (k.quelle === "nutzer" && !par?.konturen && !par?.text) {
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "modus",
          name: tr("Wirkung"),
          taste: "w",
          optionen: [
            { wert: "vereinen", name: tr("Prägen (erhaben)"), an: modus === "vereinen" },
            { wert: "abziehen", name: tr("Gravieren (vertieft)"), an: modus === "abziehen" },
            { wert: "neu", name: tr("Eigener Körper"), an: modus === "neu" },
          ],
        },
      ];
      const r = await k.frage({
        hinweis: tr("Auf Zylinder wickeln – Text, Schrifthöhe und Tiefe eingeben"),
        punkt: false,
        felder: [
          { name: tr("Text"), text: text || "FORMWERK", art: "text" },
          { name: tr("Höhe"), wert: hoehe, einheit: "mm", min: 1, max: 200 },
          { name: tr("Tiefe"), wert: Math.abs(tiefe), einheit: "mm", min: 0.1, max: 50 },
        ],
        gruppen,
        fertigErlaubt: true,
      });
      if (r.art === "wahl" && (r.wert === "vereinen" || r.wert === "abziehen" || r.wert === "neu")) {
        modus = r.wert;
        continue;
      }
      if (r.art === "text") {
        text = r.text;
        break;
      }
      if (r.art === "werte") {
        if (r.werte[0] !== undefined) hoehe = r.werte[0];
        if (r.werte[1] !== undefined) tiefe = modus === "abziehen" ? -Math.abs(r.werte[1]) : Math.abs(r.werte[1]);
        if (!text) text = "FORMWERK";
        break;
      }
      if (r.art === "fertig") {
        if (!text) text = "FORMWERK";
        break;
      }
    }
  }

  let konturen: [number, number][][] = par?.konturen ? par.konturen.map((c) => c.map((p) => [p[0] + versatzU, p[1] + versatzV] as [number, number])) : [];
  if (konturen.length === 0 && text.trim().length > 0) {
    const schriftEintrag = await schriftFinden({ schrift: par?.schrift || standardSchrift(), datei: "", index: 0 });
    const font = await schriftOeffnen(schriftEintrag);
    const tk = textKontur(font, text.trim(), { hoehe, toleranz: 0.2 });
    const cx = tk.grenzen ? (tk.grenzen.min[0] + tk.grenzen.max[0]) / 2 : 0;
    const cy = tk.grenzen ? (tk.grenzen.min[1] + tk.grenzen.max[1]) / 2 : 0;
    for (const stueck of tk.kontur) {
      konturen.push(stueck.aussen.map(([x, y]) => [x - cx + versatzU, y - cy + versatzV]));
      for (const loch of stueck.loecher) konturen.push(loch.map(([x, y]) => [x - cx + versatzU, y - cy + versatzV]));
    }
  }
  if (konturen.length === 0) throw fehler(tr("Gib entweder 2D-Konturen oder einen Text zum Aufwickeln an."));

  const tiefeEff = modus === "abziehen" ? -Math.abs(tiefe) : modus === "vereinen" ? Math.abs(tiefe) : tiefe;
  const erg = await k.kern.anfrage(
    "aufwickeln",
    {
      ...(zielObj && modus !== "neu" ? { koerper: zielObj.handle } : {}),
      zylinder: zyl,
      konturen,
      tiefe: tiefeEff,
      modus,
    },
    { signal: k.signal },
  );

  if (zielObj && modus !== "neu") {
    const neuObj: SzObjekt = { ...zielObj, handle: erg.koerper, erzeuger: undefined };
    k.uebernehmen(modus === "abziehen" ? tr("Zylinder-Gravur") : tr("Zylinder-Prägung"), {
      szene: mitObjekt(z.szene, neuObj),
      auswahl: { objekte: [zielObj.id], teile: [] },
    });
    meldung.value = {
      text: modus === "abziehen" ? tr`Gravur in „${zielObj.name}“ eingebracht` : tr`Prägung auf „${zielObj.name}“ aufgebracht`,
      art: "info",
    };
    return;
  }

  const id = neueId("o");
  const name = nummeriert(z.szene, tr("Zylinder-Prägung"));
  const neuObj: SzObjekt = {
    id,
    name,
    art: "koerper",
    handle: erg.koerper,
    platzierung: zielObj ? [...zielObj.platzierung] : [...EINS],
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
  };
  k.uebernehmen(tr("Auf Zylinder wickeln"), { szene: mitObjekt(z.szene, neuObj), auswahl: { objekte: [id], teile: [] } });
  meldung.value = { text: tr`Zylinder-Prägung „${name}“ erzeugt`, art: "info" };
}

let angemeldet = false;
export function vollcadFormenAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(GEWINDE_ID, gewindeBefehl);
  ausfuehrungSetzen(RIPPE_ID, rippeBefehl);
  ausfuehrungSetzen(FLAECHE_ENTFERNEN_ID, flaecheEntfernenBefehl);
  ausfuehrungSetzen(RUNDUNG_AENDERN_ID, rundungAendernBefehl);
  ausfuehrungSetzen(FLAECHE_TEILEN_ID, flaecheTeilenBefehl);
  ausfuehrungSetzen(VERDICKEN_ID, verdickenBefehl);
  ausfuehrungSetzen(ELLIPSE_ID, ellipseBefehl);
  ausfuehrungSetzen(SPLINE_ID, splineBefehl);
  ausfuehrungSetzen(HELIX_ID, helixBefehl);
  ausfuehrungSetzen(AUFWICKELN_ID, aufwickelnBefehl);
}
