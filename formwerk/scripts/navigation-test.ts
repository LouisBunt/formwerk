// Maus-Navigation ohne Browser: das Preset „Einfach“ (Ziehen im Leeren dreht, Mitte schiebt, Touchpad und Zange),
// die Deutung des Rads (Mausrad, Touchpad, Zange) und der beschriftete Würfel (Seiten, Hinweise, Drehung als CSS).
// Die vier älteren Presets bleiben, wie sie sind (ihre Belegung prüft auch scripts/rahmen-ui-test.tsx).
//   node scripts/navigation-test.ts
import assert from "node:assert/strict";

// Die Einstellungen lesen localStorage schon beim Laden – ein Speicher statt der Node-Warnung; die Module danach laden
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const N = await import("../src/app/ansicht/navigation.ts");
const S = await import("../src/daten/schema.ts");
const { fachwoerterIn } = await import("../src/befehle/woerter.ts");

let n = 0;
const test = (name: string, f: () => void) => {
  f();
  n++;
  console.log(`✓ ${name}`);
};
const ALTE = ["formwerk", "blender", "fusion", "plasticity"] as const;
const o = { umschalt: false, strg: false, alt: false };

test("Einfach: Mitte schiebt, Umschalt+Mitte dreht, rechts bleibt frei, Rad zoomt", () => {
  assert.deepEqual(N.mausBelegung("einfach", o), { mitte: "schieben", rechts: "keine", rad: "zoomen" });
  assert.equal(N.mausBelegung("einfach", { ...o, umschalt: true }).mitte, "drehen");
  assert.equal(N.mausBelegung("einfach", { ...o, alt: true }).rechts, "keine");
  assert.equal(N.rechtsFuerKamera("einfach"), false); // Rechtsklick bleibt das Kontextmenü
  // Gegenprobe: Formwerk unverändert
  assert.deepEqual(N.mausBelegung("formwerk", o), { mitte: "drehen", rechts: "keine", rad: "zoomen" });
});

test("Zusatztasten: bei zweien gewinnt die stärkere – Strg vor Umschalt (Formwerk, Blender), Alt vor Umschalt (Plasticity)", () => {
  const strgUmschalt = { ...o, strg: true, umschalt: true };
  for (const p of ["formwerk", "blender"] as const) {
    assert.equal(N.mausBelegung(p, strgUmschalt).mitte, "zoomen", p);
    assert.equal(N.mausBelegung(p, { ...o, strg: true }).mitte, "zoomen", p);
    assert.equal(N.mausBelegung(p, { ...o, umschalt: true }).mitte, "schieben", p);
    assert.equal(N.mausBelegung(p, o).mitte, "drehen", p);
  }
  const altUmschalt = { ...o, alt: true, umschalt: true };
  assert.equal(N.mausBelegung("plasticity", altUmschalt).rechts, "zoomen");
  assert.equal(N.mausBelegung("plasticity", { ...o, alt: true }).rechts, "zoomen");
  assert.equal(N.mausBelegung("plasticity", { ...o, umschalt: true }).rechts, "schieben");
  assert.equal(N.mausBelegung("plasticity", o).rechts, "drehen");
  assert.equal(N.mausBelegung("plasticity", altUmschalt).mitte, "schieben");
  // Fusion und Einfach kennen nur Umschalt: Strg und Alt ändern nichts
  for (const p of ["fusion", "einfach"] as const) {
    assert.equal(N.mausBelegung(p, { ...o, strg: true, alt: true }).mitte, "schieben", p);
    assert.equal(N.mausBelegung(p, { ...o, strg: true, umschalt: true }).mitte, "drehen", p);
  }
  // Rechts gehört der Kamera nur in Plasticity
  assert.deepEqual(ALTE.filter((p) => N.rechtsFuerKamera(p)), ["plasticity"]);
  assert.equal(N.rechtsFuerKamera("einfach"), false);
});

test("Links im Leeren: Einfach dreht ohne Taste, mit Umschalt oder Strg das Rechteck; die alten Presets nie", () => {
  assert.equal(N.linksImLeeren("einfach", o), "drehen");
  assert.equal(N.linksImLeeren("einfach", { ...o, alt: true }), "drehen");
  assert.equal(N.linksImLeeren("einfach", { ...o, umschalt: true }), "keine");
  assert.equal(N.linksImLeeren("einfach", { ...o, strg: true }), "keine");
  for (const p of ALTE) for (const m of [o, { ...o, umschalt: true }, { ...o, strg: true }]) assert.equal(N.linksImLeeren(p, m), "keine", p);
});

test("Rad: Einfach – Zange zoomt, Touchpad dreht (mit Umschalt schiebt), Mausrad zoomt; alte Presets zoomen immer", () => {
  const rad = (r: Partial<Parameters<typeof N.radDeuten>[1]>) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, ...r });
  assert.equal(N.radDeuten("einfach", rad({ deltaY: -3.5, ctrlKey: true })), "zoomen"); // Zange: Rad mit Strg
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 120, ctrlKey: true })), "zoomen"); // Strg + Mausrad ebenso
  assert.equal(N.radDeuten("einfach", rad({ deltaX: 3 })), "drehen");
  assert.equal(N.radDeuten("einfach", rad({ deltaX: 3, shiftKey: true })), "schieben");
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 12 })), "drehen"); // kleiner Schritt senkrecht: Touchpad
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 7.25 })), "drehen"); // Bruchteil: Touchpad
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 100 })), "zoomen"); // Mausrad
  assert.equal(N.radDeuten("einfach", rad({ deltaY: -120 })), "zoomen");
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 3, deltaMode: 1 })), "zoomen"); // zeilenweise: Mausrad
  assert.equal(N.radDeuten("einfach", rad({ deltaX: 3, deltaMode: 1 })), "zoomen");
  // Gegenprobe: die alten Presets greifen nie ein
  for (const p of ALTE) {
    assert.equal(N.radDeuten(p, rad({ deltaX: 3 })), "zoomen", p);
    assert.equal(N.radDeuten(p, rad({ deltaY: 7.25, shiftKey: true })), "zoomen", p);
  }
});

test("Touchpad in Einfach: gebrochene und waagrechte Wischer drehen, auch mit großem Betrag; erst eine ganze Raste ab 40 ist ein Mausrad", () => {
  const rad = (r: Partial<Parameters<typeof N.radDeuten>[1]>) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, ...r });
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 57.3 })), "drehen"); // gebrochen, aber über 40: kein Mausrad
  assert.equal(N.radDeuten("einfach", rad({ deltaY: -80.5 })), "drehen");
  assert.equal(N.radDeuten("einfach", rad({ deltaX: 3, deltaY: 80 })), "drehen"); // waagrecht mit großer ganzer Raste
  assert.equal(N.radDeuten("einfach", rad({ deltaX: -2, deltaY: 120 })), "drehen");
  assert.equal(N.radDeuten("einfach", rad({ deltaX: 3, deltaY: 80, shiftKey: true })), "schieben");
  assert.equal(N.radDeuten("einfach", rad({ deltaX: 40 })), "drehen"); // rein waagrecht: nie ein Mausrad
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 39 })), "drehen"); // knapp unter einer Raste
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 40 })), "zoomen"); // genau eine Raste
  assert.equal(N.radDeuten("einfach", rad({ deltaY: -40 })), "zoomen");
  assert.equal(N.radDeuten("einfach", rad({ deltaY: 80 })), "zoomen");
  // dieselben Wischer in den älteren Voreinstellungen: Rad zoomt immer
  for (const p of ALTE) {
    assert.equal(N.radDeuten(p, rad({ deltaY: 57.3 })), "zoomen", p);
    assert.equal(N.radDeuten(p, rad({ deltaX: 3, deltaY: 80 })), "zoomen", p);
  }
});

test("Rad-Eingriff: über der Leinwand je Preset, über einem Bedienelement nie", () => {
  const rad = (r: Partial<Parameters<typeof N.radDeuten>[1]>) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, ...r });
  // Leinwand: Touchpad-Wischen in „einfach“ dreht bzw. schiebt, Mausrad und Zange lässt es der Kamera (zoomen)
  assert.equal(N.radEingriff("einfach", rad({ deltaX: 3 }), true), "drehen");
  assert.equal(N.radEingriff("einfach", rad({ deltaX: 3, shiftKey: true }), true), "schieben");
  assert.equal(N.radEingriff("einfach", rad({ deltaY: 100 }), true), null);
  assert.equal(N.radEingriff("einfach", rad({ deltaY: 5, ctrlKey: true }), true), null);
  for (const p of ALTE) assert.equal(N.radEingriff(p, rad({ deltaX: 3 }), true), null, p);
  // Gegenprobe: dieselbe Wischgeste über einer Liste, Karte oder einem Panel greift nie ein
  for (const p of [...ALTE, "einfach"] as const) assert.equal(N.radEingriff(p, rad({ deltaX: 3 }), false), null, p);
  assert.equal(N.radEingriff("einfach", rad({ deltaY: 7.25 }), false), null);
});

test("Kamera-Tasten: in der Ortho-Ansicht zoomt das Rad (und jede Zoom-Belegung) wirklich, sonst fährt es (Zoom-Ziehen übernimmt die Ansicht); links bleibt der Auswahl", () => {
  const A = { NONE: 0, ROTATE: 1, TRUCK: 2, DOLLY: 3, ZOOM: 9 };
  const ohneZoom = { NONE: 0, ROTATE: 1, TRUCK: 2, DOLLY: 3 };
  // Formwerk: Mitte dreht, Umschalt+Mitte schiebt, Strg+Mitte zoomt
  assert.deepEqual(N.kameraTasten(N.mausBelegung("formwerk", o), A, true), { left: 0, middle: 1, right: 0, wheel: 9 });
  assert.deepEqual(N.kameraTasten(N.mausBelegung("formwerk", o), A, false), { left: 0, middle: 1, right: 0, wheel: 3 });
  assert.deepEqual(N.kameraTasten(N.mausBelegung("formwerk", o), A), { left: 0, middle: 1, right: 0, wheel: 3 }, "ohne Angabe: Perspektive");
  assert.equal(N.kameraTasten(N.mausBelegung("formwerk", { ...o, umschalt: true }), A, true).middle, 2, "schieben ist TRUCK");
  assert.equal(N.kameraTasten(N.mausBelegung("formwerk", { ...o, umschalt: true }), A, false).middle, 2);
  assert.equal(N.kameraTasten(N.mausBelegung("formwerk", { ...o, strg: true }), A, true).middle, 9, "Strg+Mitte zoomt in Ortho");
  assert.equal(N.kameraTasten(N.mausBelegung("formwerk", { ...o, strg: true }), A, false).middle, 0, "Strg+Mitte in Perspektive: die Ansicht zoomt selbst (zoomZumPunkt)");
  // Plasticity: Rechts dreht, Alt+Rechts zoomt
  assert.equal(N.kameraTasten(N.mausBelegung("plasticity", o), A, true).right, 1);
  assert.equal(N.kameraTasten(N.mausBelegung("plasticity", { ...o, alt: true }), A, true).right, 9);
  assert.equal(N.kameraTasten(N.mausBelegung("plasticity", { ...o, alt: true }), A, false).right, 0); // ebenso Alt+Rechts
  // Einfach: Mitte schiebt, links gehört nie der Kamera (das Ziehen im Leeren läuft über linksImLeeren)
  const einfach = N.kameraTasten(N.mausBelegung("einfach", o), A, true);
  assert.deepEqual(einfach, { left: 0, middle: 2, right: 0, wheel: 9 });
  // Ohne eigene Zoom-Aktion (ältere Kamera-Bibliothek) fällt Ortho auf Fahren zurück
  assert.equal(N.kameraTasten(N.mausBelegung("formwerk", o), ohneZoom, true).wheel, 3);
});

// Schieben und Zoomen mit der Tiefe unter dem Zeiger. Kleine Lochkamera (Blick, rechts, oben; f in px) und das
// Schieben wie camera-controls: mm je Pixel aus dem Abstand zum Ziel (2·d·tan(fov/2) / Bildhöhe)
type P3 = [number, number, number];
const FOV = 45, H = 800;
const f = H / 2 / Math.tan((FOV * Math.PI) / 360);
const minus = (a: readonly number[], b: readonly number[]): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: readonly number[]): P3 => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const kreuz = (a: readonly number[], b: readonly number[]): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function bild(k: { position: readonly number[]; ziel: readonly number[] }, p: readonly number[]) {
  const vor = norm(minus(k.ziel, k.position)), rechts = norm(kreuz(vor, [0, 0, 1])), oben = kreuz(rechts, vor);
  const v = minus(p, k.position), t = dot(v, vor);
  return { x: (f * dot(v, rechts)) / t, y: (-f * dot(v, oben)) / t };
}
// camera-controls truck: Kamera und Ziel um px Pixel (in der Tiefe des Ziels) nach links → das Bild wandert nach rechts
function schieben(k: { position: P3; ziel: P3 }, px: number) {
  const vor = norm(minus(k.ziel, k.position)), rechts = norm(kreuz(vor, [0, 0, 1]));
  const d = Math.hypot(...minus(k.position, k.ziel));
  const mm = (px * 2 * d * Math.tan((FOV * Math.PI) / 360)) / H;
  const zu = (a: P3): P3 => [a[0] - rechts[0] * mm, a[1] - rechts[1] * mm, a[2] - rechts[2] * mm];
  return { position: zu(k.position), ziel: zu(k.ziel) };
}
// Nah an einer Fläche, das Ziel hängt 1,5 mm vor der Kamera (so endete das Heranzoomen bisher)
const P: P3 = [10, 5, 10];
const blickNah = norm([0.3, -0.5, 0.8]);
const nah = { position: [P[0] + blickNah[0] * 30, P[1] + blickNah[1] * 30, P[2] + blickNah[2] * 30] as P3, ziel: [0, 0, 0] as P3 };
nah.ziel = [nah.position[0] - blickNah[0] * 1.5, nah.position[1] - blickNah[1] * 1.5, nah.position[2] - blickNah[2] * 1.5];
const fern = { position: [P[0] + 900, P[1] - 1200, P[2] + 900] as P3, ziel: [0, 0, 0] as P3 };

test("Schieben: mit dem Ziel auf der Tiefe des Punkts unter dem Zeiger geht der Punkt 1:1 mit der Maus – nah wie fern", () => {
  for (const k of [nah, fern]) {
    const ziel = N.zielAufTiefe(k, P);
    assert.ok(ziel);
    const neu = { position: k.position, ziel };
    // Kamera bleibt, Blickrichtung bleibt: das Bild ändert sich nicht
    const a = bild(k, P), b = bild(neu, P);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
    const danach = bild(schieben(neu, 100), P);
    assert.ok(Math.abs(danach.x - a.x - 100) < 0.5 && Math.abs(danach.y - a.y) < 0.5, `${danach.x - a.x}`);
  }
  // Gegenprobe (der alte Stand): nah, Ziel 1,5 mm vor der Kamera – 100 px Maus schieben den Punkt nur um 5 px
  const alt = bild(schieben(nah, 100), P).x - bild(nah, P).x;
  assert.ok(alt > 4 && alt < 6, `${alt}`);
  // Punkt hinter der Kamera: kein neues Ziel
  assert.equal(N.zielAufTiefe(nah, [nah.position[0] + blickNah[0] * 5, nah.position[1] + blickNah[1] * 5, nah.position[2] + blickNah[2] * 5]), null);
});

test("Zoom zum Zeiger: der Punkt bleibt an seiner Stelle, jeder Schritt rückt gleich weit (nah wie fern), Grenzen halten", () => {
  const Q: P3 = [14, 2, 10]; // Punkt unter dem Zeiger, nicht in der Bildmitte
  for (const k of [nah, fern]) {
    const vorher = bild(k, Q);
    const dQ = Math.hypot(...minus(k.position, Q));
    const z = N.zoomZumPunkt(k, Q, N.radFaktor({ deltaY: -120, deltaMode: 0, ctrlKey: false }), { min: 1, max: 100_000 });
    const nachher = bild(z, Q);
    assert.ok(Math.hypot(nachher.x - vorher.x, nachher.y - vorher.y) < 1e-6, "Punkt wandert");
    // Abstand zum Punkt: Faktor 0,95^4 – unabhängig davon, wie weit das alte Ziel weg war
    assert.ok(Math.abs(Math.hypot(...minus(z.position, Q)) / dQ - Math.pow(0.95, 4)) < 1e-9);
    // Blickrichtung bleibt, Ziel in der Tiefe von Q
    const v0 = norm(minus(k.ziel, k.position)), v1 = norm(minus(z.ziel, z.position));
    assert.ok(dot(v0, v1) > 1 - 1e-12);
    assert.ok(Math.abs(Math.hypot(...minus(z.ziel, z.position)) - dot(minus(Q, z.position), v1)) < 1e-9);
  }
  // 60 Rasten hinein enden 1 mm vor dem Punkt, nie dahinter; hinaus nie über max
  let k: { position: P3; ziel: P3 } = fern;
  for (let i = 0; i < 60; i++) k = N.zoomZumPunkt(k, Q, N.radFaktor({ deltaY: -120, deltaMode: 0, ctrlKey: false }), { min: 1, max: 100_000 });
  assert.ok(Math.abs(Math.hypot(...minus(k.position, Q)) - 1) < 1e-9);
  for (let i = 0; i < 200; i++) k = N.zoomZumPunkt(k, Q, N.radFaktor({ deltaY: 120, deltaMode: 0, ctrlKey: false }), { min: 1, max: 100_000 });
  assert.ok(Math.abs(Math.hypot(...minus(k.position, Q)) - 100_000) < 1e-6);
});

test("Rad-Faktor wie camera-controls: Raste 120 px ≈ 1,23, Zeile = 10 px, Zange wie Pixel, höchstens 10 Schritte", () => {
  const r = (deltaY: number, deltaMode = 0, ctrlKey = false) => N.radFaktor({ deltaY, deltaMode, ctrlKey });
  assert.ok(Math.abs(r(120) - Math.pow(0.95, -4)) < 1e-12);
  assert.ok(Math.abs(r(-120) * r(120) - 1) < 1e-12);
  assert.ok(r(-120) < 1 && r(120) > 1);
  assert.ok(Math.abs(r(3, 1) - r(30)) < 1e-12);
  assert.ok(Math.abs(r(3, 1, true) - r(3)) < 1e-12); // Zange: kommt in Pixeln
  assert.equal(r(5000), Math.pow(0.95, -10));
  assert.equal(r(0), 1);
});

// matrix3d ist spaltenweise: die ersten vier Zahlen sind die erste Spalte
const zahlen = (s: string) => {
  const m = /^matrix3d\((.*)\)$/.exec(s);
  assert.ok(m, s);
  return m[1].split(",").map(Number);
};
const nahe = (ist: number[], soll: number[]) => ist.forEach((w, i) => assert.ok(Math.abs(w - soll[i]) < 1e-9, `${ist} statt ${soll}`));

test("Würfel: Blick von vorne ist die Einheitsdrehung, von oben 90° um X, von rechts 90° um Y", () => {
  nahe(zahlen(N.wuerfelMatrix({ position: [0, -100, 0], ziel: [0, 0, 0], oben: [0, 0, 1] })), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Abstand und Ziel ändern nur den Ort, nicht die Drehung
  nahe(zahlen(N.wuerfelMatrix({ position: [5, -7, 3], ziel: [5, 300, 3], oben: [0, 0, 1] })), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // von oben, Bildschirm-oben = hinten (+Y): die Oberseite zeigt zum Betrachter (CSS rotateX(-90deg))
  nahe(zahlen(N.wuerfelMatrix({ position: [0, 0, 100], ziel: [0, 0, 0], oben: [0, 1, 0] })), [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
  // von rechts (+X): die rechte Seite zeigt zum Betrachter (CSS rotateY(-90deg))
  nahe(zahlen(N.wuerfelMatrix({ position: [100, 0, 0], ziel: [0, 0, 0], oben: [0, 0, 1] })), [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1]);
  // keine „-0“ im CSS-Text
  assert.ok(!N.wuerfelMatrix({ position: [0, 0, 100], ziel: [0, 0, 0], oben: [0, 1, 0] }).includes("-0,"));
});

test("Würfel: sechs Seiten mit Text und Hinweis", () => {
  assert.deepEqual(Object.keys(N.WUERFEL_SEITEN).sort(), ["hinten", "links", "oben", "rechts", "unten", "vorne"]);
  assert.deepEqual(N.WUERFEL_SEITEN.oben, { text: "Oben", tipp: "Von oben ansehen" });
  assert.deepEqual(N.WUERFEL_SEITEN.vorne, { text: "Vorne", tipp: "Von vorne ansehen" });
  for (const s of Object.values(N.WUERFEL_SEITEN)) assert.equal(s.tipp, `Von ${s.text.toLowerCase()} ansehen`);
});

test("Liste der Presets: „einfach“ steht am Ende, die Vorgabe bleibt „formwerk“", () => {
  assert.deepEqual([...S.MAUS_PRESETS], [...ALTE, "einfach"]);
  assert.equal(S.EinstellungenSchema.parse({}).maus, "formwerk");
  assert.equal(S.EinstellungenSchema.parse({ maus: "einfach" }).maus, "einfach");
  assert.equal(N.PRESET_NAMEN.einfach.name, "Einfach");
  assert.equal(N.PRESET_NAMEN.einfach.text, "Ziehen im Leeren dreht · Mitte schiebt · Rad zoomt · Touchpad: zwei Finger drehen, Zange zoomt");
});

test("Texte in Alltagssprache: Maushilfe „Einfach“ und Würfel", () => {
  const texte = [N.PRESET_NAMEN.einfach.name, N.PRESET_NAMEN.einfach.text, ...Object.values(N.WUERFEL_SEITEN).flatMap((s) => [s.text, s.tipp])];
  for (const t of texte) assert.deepEqual(fachwoerterIn(t), [], t);
});

console.log(`\n${n} Tests grün`);
