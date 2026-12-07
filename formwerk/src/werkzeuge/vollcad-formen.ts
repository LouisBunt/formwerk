// Voll-CAD 3D-Werkzeuge (Etappe 1e):
// - koerper.gewinde: echte helikale 3D-ISO-60°-Gewinde (Außen- & Innengewinde, M3..M30 oder frei, Spiel & Linksgewinde)
// - koerper.rippe:   Verstärkungsrippe / Steg entlang einer Linie oder zweier Punkte, optional direkt mit Zielkörper vereint

import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import type { Ebene, Handle, Vec3 } from "../kern2/protokoll.ts";
import { punktLage } from "../skizze/skizze.ts";
import { tr } from "../sprache/sprache.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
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

let angemeldet = false;
export function vollcadFormenAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(GEWINDE_ID, gewindeBefehl);
  ausfuehrungSetzen(RIPPE_ID, rippeBefehl);
}
