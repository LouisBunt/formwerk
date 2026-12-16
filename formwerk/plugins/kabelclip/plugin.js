// @ts-check
// Kabelclip – offener Clip für ein Kabel, liegend auf Z = 0 (Drucklage ohne Überhänge).
// Alle Maße frei gewählt; Öffnung oben entspricht 75 % des Kabeldurchmessers zum Einrasten.
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {"kleben" | "schrauben"} Befestigungsart */
/** @typedef {{ kabelDurchmesser: number, wand: number, breite: number, befestigungsart: Befestigungsart }} KabelclipWerte */
/**
 * @typedef {{
 *   kabelDurchmesser: number,
 *   wand: number,
 *   breite: number,
 *   befestigungsart: Befestigungsart,
 *   rInnen: number,
 *   rAussen: number,
 *   oeffnung: number,
 *   lasche: number,
 *   schraubenDurchmesser: number,
 *   gesamtBreite: number,
 *   gesamtTiefe: number,
 *   volumen: number
 * }} KabelclipPlan
 */
/** @typedef {{ ok: true, plan: KabelclipPlan } | { ok: false, fehler: string, feld: string }} KabelclipRechnung */

const zahl = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 2 });

/**
 * Fläche des vertikalen Streifens [-a, a] in der oberen Kreishälfte mit Radius r.
 * @param {number} r
 * @param {number} a
 */
function streifenFlaeche(r, a) {
  return a * Math.sqrt(r * r - a * a) + r * r * Math.asin(a / r);
}

/**
 * Rein, ohne Kern und ohne fw (der Test importiert sie): Werte prüfen und Geometrie vorrechnen.
 * @param {KabelclipWerte} p
 * @returns {KabelclipRechnung}
 */
export function kabelclipPlanen(p) {
  if (!Number.isFinite(p.kabelDurchmesser) || p.kabelDurchmesser < 3 || p.kabelDurchmesser > 15) {
    return { ok: false, fehler: "Kabeldurchmesser muss zwischen 3 und 15 mm liegen", feld: "kabelDurchmesser" };
  }
  if (!Number.isFinite(p.wand) || p.wand < 1.5 || p.wand > 5) {
    return { ok: false, fehler: "Wandstärke muss zwischen 1,5 und 5 mm liegen", feld: "wand" };
  }
  if (!Number.isFinite(p.breite) || p.breite < 8 || p.breite > 30) {
    return { ok: false, fehler: "Breite muss zwischen 8 und 30 mm liegen", feld: "breite" };
  }
  if (p.befestigungsart !== "kleben" && p.befestigungsart !== "schrauben") {
    return { ok: false, fehler: "Befestigungsart muss kleben oder schrauben sein", feld: "befestigungsart" };
  }

  const rInnen = p.kabelDurchmesser / 2;
  const rAussen = rInnen + p.wand;
  const oeffnung = p.kabelDurchmesser * 0.75;
  const a = oeffnung / 2;
  const schraubenDurchmesser = 3.5;
  const lasche = p.befestigungsart === "schrauben" ? schraubenDurchmesser + 2 * p.wand : 0;

  if (p.befestigungsart === "schrauben" && p.breite < schraubenDurchmesser + 3) {
    return { ok: false, fehler: "Für Schraublaschen muss die Breite mindestens 6,5 mm sein", feld: "breite" };
  }

  // Analytisches Volumen:
  // Grundkörper (Rechteck [-R, R] x [0, R] + oberer Halbkreis R) - Innenkreis r - oberer Schlitz
  const schlitzFlaeche = streifenFlaeche(rAussen, a) - streifenFlaeche(rInnen, a);
  const clipFlaeche = 2 * rAussen * rAussen + 0.5 * Math.PI * rAussen * rAussen - Math.PI * rInnen * rInnen - schlitzFlaeche;
  let volumen = clipFlaeche * p.breite;

  if (p.befestigungsart === "schrauben") {
    const rSchraube = schraubenDurchmesser / 2;
    volumen += 2 * lasche * p.wand * p.breite - 2 * Math.PI * rSchraube * rSchraube * p.wand;
  }

  return {
    ok: true,
    plan: {
      ...p,
      rInnen,
      rAussen,
      oeffnung,
      lasche,
      schraubenDurchmesser,
      gesamtBreite: 2 * (rAussen + lasche),
      gesamtTiefe: rAussen + Math.sqrt(rAussen * rAussen - a * a),
      volumen,
    },
  };
}

/** @param {KabelclipWerte} p */
function beispielErwartet(p) {
  const r = kabelclipPlanen(p);
  if (!r.ok) throw new Error(r.fehler);
  const halbX = r.plan.gesamtBreite / 2;
  return {
    neu: 1,
    volumen: r.plan.volumen,
    min: /** @type {[number, number, number]} */ ([-halbX, 0, 0]),
    max: /** @type {[number, number, number]} */ ([halbX, r.plan.gesamtTiefe, r.plan.breite]),
  };
}

/** @param {Formwerk} fw */
export default function (fw) {
  fw.erzeuger({
    art: "kabelclip",
    version: 1,
    name: "Kabelclip",
    parameter: {
      kabelDurchmesser: fw.mm(6, { name: "Kabel-Ø", min: 3, max: 15, schritt: 0.5, ort: "seite" }),
      wand: fw.mm(2.5, { name: "Wand", min: 1.5, max: 5, schritt: 0.5, ort: "seite" }),
      breite: fw.mm(12, { name: "Breite", min: 8, max: 30, schritt: 1, ort: "seite" }),
      befestigungsart: fw.wahl(
        "kleben",
        [
          { wert: "kleben", name: "Kleben" },
          { wert: "schrauben", name: "Schrauben" },
        ],
        { name: "Befestigung", ort: "seite" },
      ),
    },
    katalog: {
      symbol: "C",
      kategorie: "vorlagen",
      suchbegriffe: ["kabelclip", "kabel", "clip", "halter", "cable clip"],
      beschreibung: "Offener Kabelclip mit Klebe- oder Schraubbefestigung",
    },
    masse: { z: { param: "breite" } },
    beispiele: [
      {
        antworten: ["kabelDurchmesser=6", "wand=2.5", "breite=12", "befestigungsart=kleben", "fertig"],
        ergebnis: "Kabelclip für 6 mm Kabel zum Kleben",
        erwartet: beispielErwartet({ kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "kleben" }),
      },
      {
        antworten: ["kabelDurchmesser=8", "wand=2", "breite=14", "befestigungsart=schrauben", "fertig"],
        ergebnis: "Kabelclip für 8 mm Kabel mit Schraublaschen",
        erwartet: beispielErwartet({ kabelDurchmesser: 8, wand: 2, breite: 14, befestigungsart: "schrauben" }),
      },
    ],
    plan(p) {
      const r = kabelclipPlanen(/** @type {KabelclipWerte} */ (p));
      if (!r.ok) throw fw.fehler(r.fehler, r.feld);
      return {
        plan: r.plan,
        info: [
          { name: "Außenmaße", wert: `${zahl(r.plan.gesamtBreite)} × ${zahl(r.plan.gesamtTiefe)} × ${zahl(r.plan.breite)} mm` },
          { name: "Öffnung", wert: `${zahl(r.plan.oeffnung)} mm` },
        ],
      };
    },
    async bauen(plan, kern) {
      const p = /** @type {KabelclipPlan} */ (plan);
      const R = p.rAussen;
      const r = p.rInnen;
      const w = p.wand;
      const b = p.breite;

      // 1. Grundkörper: unterer Block [-R, R] x [0, R] + oberer Zylinder (Radius R um (0, R))
      const basis = await kern.quader({ ecke: [-R, 0, 0], groesse: [2 * R, R, b] });
      const bogen = await kern.zylinder({ basis: [0, R, 0], achse: [0, 0, 1], radius: R, hoehe: b });
      let koerper = await kern.vereinen(basis, bogen);

      // 2. Optional: seitliche Schraublaschen anbauen
      if (p.befestigungsart === "schrauben") {
        const lascheLinks = await kern.quader({ ecke: [-(R + p.lasche), 0, 0], groesse: [p.lasche + 0.5, w, b] });
        const lascheRechts = await kern.quader({ ecke: [R - 0.5, 0, 0], groesse: [p.lasche + 0.5, w, b] });
        koerper = await kern.vereinen(koerper, [lascheLinks, lascheRechts]);
      }

      // 3. Abziehen: Kabelkanal + obere Einrastöffnung (+ Schraublöcher)
      const abzug = [];
      abzug.push(await kern.zylinder({ basis: [0, R, -1], achse: [0, 0, 1], radius: r, hoehe: b + 2 }));
      abzug.push(await kern.quader({ ecke: [-p.oeffnung / 2, R, -1], groesse: [p.oeffnung, R + 2, b + 2] }));

      if (p.befestigungsart === "schrauben") {
        const xLoch = R + p.lasche / 2;
        const rLoch = p.schraubenDurchmesser / 2;
        abzug.push(await kern.zylinder({ basis: [-xLoch, -1, b / 2], achse: [0, 1, 0], radius: rLoch, hoehe: w + 2 }));
        abzug.push(await kern.zylinder({ basis: [xLoch, -1, b / 2], achse: [0, 1, 0], radius: rLoch, hoehe: w + 2 }));
      }

      const clip = await kern.abziehen(koerper, abzug);
      return { teile: [{ rolle: "kabelclip", name: "Kabelclip", handle: clip, druckOben: [0, 0, 1] }] };
    },
  });
}
