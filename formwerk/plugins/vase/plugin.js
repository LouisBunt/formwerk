// Vase – mitgeliefertes Formwerk-Plugin (docs/plugins.md#mitgelieferte-plugins). Eine Datei, keine Importe: sie läuft
// in der Zelle des Plugins und sieht von Formwerk nur das SDK `fw` und während eines Baus den Kern.
//
// Glattes Rotationsprofil als Funktion r(z): vier Radien an festen relativen Höhen, dazwischen formtreue kubische
// Hermite-Stücke (PCHIP) – keine Schleifen, keine negativen Radien. Es entsteht ein Vollkörper; zur dünnen Vase
// macht ihn erst der Slicer („Spiralvase“).
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {{ fuss: number, bauch: number, hals: number, lippe: number, hoehe: number, durchmesser: number }} VaseParameter */
/** @typedef {{ z: number, hoehe: number, koeffizienten: [number, number, number, number] }} VaseStueck */
/** @typedef {{ parameter: VaseParameter, stuetzpunkte: [number, number][], stuecke: VaseStueck[], aussen: [number, number][], gerade: boolean, volumen: number }} VasePlan */

/** @type {Readonly<VaseParameter>} */
export const VASE_VORGABEN = Object.freeze({ fuss: 0.7, bauch: 1, hals: 0.4, lippe: 0.55, hoehe: 150, durchmesser: 80 });
// Die vier Regler beschreiben Radien an festen relativen Höhen; Ø ist der Bezugsdurchmesser.
// Alle Regler auf 1 ergeben einen Zylinder mit genau diesem Ø.
export const VASE_HOEHEN = Object.freeze([0, 0.42, 0.82, 1]);

const ANTEIL = { min: 0.15, max: 1, schritt: 0.01 };
const MASS = { min: 1, max: 500, schritt: 1 };
const FELDER = [
  { id: "fuss", name: "Fuß", ...ANTEIL },
  { id: "bauch", name: "Bauch", ...ANTEIL },
  { id: "hals", name: "Hals", ...ANTEIL },
  { id: "lippe", name: "Lippe", ...ANTEIL },
  { id: "hoehe", name: "Höhe", einheit: " mm", ...MASS },
  { id: "durchmesser", name: "Ø", einheit: " mm", ...MASS },
];
const zahl = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 3 });
const falsch = (text, feld) => Object.assign(new Error(text), { feld });

/** Vorgaben + Eingabe, geprüft. Wirft einen Fehler mit `feld`; die Eingabe bleibt unberührt. */
function lesen(eingabe) {
  if (eingabe === null || typeof eingabe !== "object") throw new Error("Vase: Parameter fehlen");
  /** @type {any} */
  const p = {};
  for (const f of FELDER) {
    const x = eingabe[f.id] === undefined ? VASE_VORGABEN[f.id] : eingabe[f.id];
    if (typeof x !== "number" || !Number.isFinite(x)) throw falsch(`${f.name}: Zahl erwartet`, f.id);
    if (x < f.min) throw falsch(`${f.name}: mindestens ${zahl(f.min)}${f.einheit ?? ""}`, f.id);
    if (x > f.max) throw falsch(`${f.name}: höchstens ${zahl(f.max)}${f.einheit ?? ""}`, f.id);
    p[f.id] = x;
  }
  return p;
}

// PCHIP: harmonisches Mittel innerer Sekanten, einseitige begrenzte Endsteigung. Eine lokale Extremstelle bekommt
// die Ableitung 0; kein Überschwingen über die Radien der beiden Stützpunkte eines Stücks.
function steigungen(p) {
  const h = p.slice(1).map((v, i) => v[1] - p[i][1]);
  const s = p.slice(1).map((v, i) => (v[0] - p[i][0]) / h[i]);
  const rand = (a, b, ha, hb) => {
    const m = ((2 * ha + hb) * a - ha * b) / (ha + hb);
    return Math.sign(m) !== Math.sign(a) ? 0 : Math.sign(a) !== Math.sign(b) && Math.abs(m) > Math.abs(3 * a) ? 3 * a : m;
  };
  return [
    rand(s[0], s[1], h[0], h[1]),
    ...s.slice(1).map((b, i) => {
      const a = s[i];
      if (a * b <= 0) return 0;
      const w1 = 2 * h[i + 1] + h[i];
      const w2 = h[i + 1] + 2 * h[i];
      return (w1 + w2) / (w1 / a + w2 / b);
    }),
    rand(s.at(-1), s.at(-2), h.at(-1), h.at(-2)),
  ];
}

function stueckBei(plan, z) {
  if (typeof z !== "number" || !Number.isFinite(z) || z < 0 || z > plan.parameter.hoehe) throw new Error("Vasenhöhe außerhalb des Profils");
  return plan.stuecke.find((s) => z <= s.z + s.hoehe) ?? plan.stuecke.at(-1);
}

/** Radius der Außenkante in der Höhe z (0 … hoehe). */
export function vaseRadius(plan, z) {
  const s = stueckBei(plan, z);
  const t = (z - s.z) / s.hoehe;
  const [a, b, c, d] = s.koeffizienten;
  return ((d * t + c) * t + b) * t + a;
}

/** Steigung dr/dz der Außenkante in der Höhe z. */
export function vaseSteigung(plan, z) {
  const s = stueckBei(plan, z);
  const t = (z - s.z) / s.hoehe;
  const [, b, c, d] = s.koeffizienten;
  return (b + 2 * c * t + 3 * d * t * t) / s.hoehe;
}

/**
 * Das Profil zu den Parametern – reine Daten, die auch den Weg aus der Zelle und zurück überstehen.
 * @param {Partial<VaseParameter>} [eingabe]
 * @returns {VasePlan}
 */
export function vaseProfil(eingabe = {}) {
  const p = lesen(eingabe);
  const radien = [p.fuss, p.bauch, p.hals, p.lippe].map((x) => (x * p.durchmesser) / 2);
  const stuetzpunkte = radien.map((r, i) => [r, VASE_HOEHEN[i] * p.hoehe]);
  const m = steigungen(stuetzpunkte);
  const stuecke = stuetzpunkte.slice(1).map(([r1, z1], i) => {
    const [r0, z0] = stuetzpunkte[i];
    const h = z1 - z0;
    const delta = r1 - r0;
    return { z: z0, hoehe: h, koeffizienten: [r0, h * m[i], 3 * delta - h * (2 * m[i] + m[i + 1]), -2 * delta + h * (m[i] + m[i + 1])] };
  });
  const gerade = stuetzpunkte.every(([r, z]) => Math.abs(r - (radien[0] + ((radien[3] - radien[0]) * z) / p.hoehe)) < 1e-10);
  // Gleichmäßige Höhen vermeiden entartete Punkte. Der CAD-Spline interpoliert die formtreue Kurve;
  // die Teilung 1/48 ist von der Anzeige unabhängig.
  const teilplan = { parameter: p, stuecke };
  const aussen = gerade
    ? [stuetzpunkte[0], stuetzpunkte[3]]
    : Array.from({ length: 49 }, (_, i) => {
        const z = (p.hoehe * i) / 48;
        return [vaseRadius(teilplan, z), z];
      });
  // ∫ π r(z)² dz analytisch: das Quadrat eines Kubikpolynoms hat Grad 6
  const volumen =
    Math.PI *
    stuecke.reduce((summe, s) => {
      let integral = 0;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) integral += (s.koeffizienten[i] * s.koeffizienten[j]) / (i + j + 1);
      return summe + s.hoehe * integral;
    }, 0);
  return { parameter: p, stuetzpunkte, stuecke, aussen, gerade, volumen };
}

/**
 * Außenkante, Boden, Deckel und Achse als Kurven in der XZ-Ebene → ein Bereich → um Z gedreht.
 * Gerade Profile (Zylinder, Kegelstumpf) bekommen eine Linie und damit exakte Flächen, alle anderen einen Spline.
 * @param {VasePlan} plan
 * @param {import("../formwerk").Kern} kern
 */
async function vaseBauen(plan, kern) {
  const h = plan.parameter.hoehe;
  const r0 = plan.aussen[0][0];
  const r1 = plan.aussen.at(-1)[0];
  const kanten = [
    { art: "linie", a: [0, 0, 0], b: [r0, 0, 0] },
    plan.gerade ? { art: "linie", a: [r0, 0, 0], b: [r1, 0, h] } : { art: "spline", punkte: plan.aussen.map(([r, z]) => [r, 0, z]) },
    { art: "linie", a: [r1, 0, h], b: [0, 0, h] },
    { art: "linie", a: [0, 0, h], b: [0, 0, 0] },
  ];
  const kurven = [];
  for (const def of kanten) kurven.push(await kern.kurve(def));
  const regionen = await kern.regionen({ ursprung: [0, 0, 0], normale: [0, -1, 0], xRichtung: [1, 0, 0] }, kurven);
  if (regionen.length !== 1) throw new Error(`Vasenprofil ergab ${regionen.length} Bereiche statt einem`);
  const handle = await kern.drehen(regionen[0], { punkt: [0, 0, 0], richtung: [0, 0, 1] });
  const info = await kern.info(handle);
  if (!info.gueltig || info.koerper !== 1 || !(info.volumen > 0)) throw new Error("Vasenprofil erzeugt keinen gültigen geschlossenen Körper");
  return {
    teile: [{ rolle: "vase", name: "Vase", handle, druckOben: [0, 0, 1], druckbar: true }],
    hinweise: ["Vollkörper: im Slicer Spiralvase aktivieren; Boden und offene Oberseite dort einstellen"],
  };
}

/** @param {Formwerk} fw */
export default function (fw) {
  const anteil = (f) => fw.zahl(VASE_VORGABEN[f.id], { name: f.name, abschnitt: "Profil", regler: true, min: f.min, max: f.max, schritt: f.schritt });
  const mass = (f) => fw.mm(VASE_VORGABEN[f.id], { name: f.name, abschnitt: "Maße", regler: true, min: f.min, max: f.max, schritt: f.schritt });
  fw.erzeuger({
    art: "vase",
    version: 1,
    name: "Vase",
    parameter: Object.fromEntries(FELDER.map((f) => [f.id, f.einheit ? mass(f) : anteil(f)])),
    hinweis: "Vase – Regler ändern, Enter übernimmt den Vollkörper",
    info: [
      { name: "Profil", wert: "Fuß / Bauch / Hals / Lippe: Anteil des Nenn-Ø an 0 / 42 / 82 / 100 % der Höhe" },
      { name: "Slicer", wert: "Spiralvase aktivieren; Boden und offene Oberseite im Slicer einstellen" },
    ],
    katalog: {
      symbol: "♧",
      suchbegriffe: ["vase", "vasenmodus", "spiralvase", "drehkörper", "rotationskörper", "gefäß"],
      beschreibung: "Fuß, Bauch, Hals und Lippe als glattes Drehprofil – ein Vollkörper, der sich als Spiralvase drucken lässt",
    },
    mehrteilVorschau: true,
    masse: { x: { param: "durchmesser", faktor: 1 }, y: { param: "durchmesser", faktor: 1 }, z: { param: "hoehe", faktor: 1 } },
    hilfe: {
      ablauf: ["hoehe und durchmesser in mm; fuss, bauch, hals, lippe als Ø-Anteile 0.15…1 ändern; fertig übernimmt"],
      hinweise: [
        "Fuß/Bauch/Hals/Lippe liegen bei 0/42/82/100 % der Höhe. Alle vier = 1 ergeben den Zylinder.",
        "Es entsteht ein Vollkörper mit ebenem Boden auf Z=0: Spiralvase, Boden und offene Oberseite im Slicer einstellen.",
      ],
    },
    beispiele: [
      {
        antworten: ["hoehe=60", "durchmesser=40", "fuss=1", "bauch=1", "hals=1", "lippe=1", "fertig"],
        ergebnis: "Zylinder Ø40 × 60 mm als Vollkörper",
        erwartet: { neu: 1, volumen: Math.PI * 20 ** 2 * 60, min: [-20, -20, 0], max: [20, 20, 60] },
      },
      {
        antworten: ["hoehe=60", "durchmesser=40", "fuss=0.5", "bauch=0.71", "hals=0.91", "lippe=1", "fertig"],
        ergebnis: "Kegelstumpf Ø20 unten, Ø40 oben, Höhe 60 mm",
        erwartet: { neu: 1, volumen: (Math.PI * 60 * (10 ** 2 + 10 * 20 + 20 ** 2)) / 3, min: [-20, -20, 0], max: [20, 20, 60] },
      },
    ],
    plan(p) {
      const plan = vaseProfil(p);
      return { plan, info: [{ name: "Vollkörper", wert: `${(plan.volumen / 1000).toLocaleString("de-DE", { maximumFractionDigits: 2 })} cm³ · erst im Slicer aushöhlen` }] };
    },
    bauen: vaseBauen,
  });
}
