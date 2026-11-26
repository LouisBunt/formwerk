// Greifen und Verschieben ohne Oberfläche (dazu Regressionen):
// 1. Zug-Mathe (src/app/ansicht/zugmathe.ts): Umschalt = Präzision ohne Sprung, verankert am sichtbaren Wert;
//    Zahl tippen während des Ziehens (exakter Abstand, Ebenen mit Tab und x/y/z)
// 2. Gizmo mit echten three.js-Strahlen: ein Pfeil entlang des Blicks ist nicht greifbar (kein Riesenversatz)
// 3. transform.ts gegen den Kern: gedrehte Kugel auf das Bett (exakt), zwei schnelle Kurvenzüge (beide kommen an),
//    Auswahl während des Einbackens, Rückgängig während des Einbackens (verwirft, Wiederholen bleibt)
// Dazu: Farb-Tokens und Hover-Ziele, Tönung ohne Puffer-Upload bei 5000 Flächen,
// Aufs Bett legen (gedrehter Zylinder liegt exakt auf, z = 5 → 0, schon aufliegend → kein Schritt), Weltgröße
// 5. Zug-Automat, Kopie, Vorschau-Liste: transform.ziehen im Rahmen, Zugebene, relatives Raster, Umschalt+D,
//    G ohne Maus, G folgt der Maus, Basispunkt, Kopie, Griff-Klick, wartende Kurven-Übernahmen,
//    Vorschau-Liste (3 Körper mit Matrizen, 2 Originale ausgeblendet, nach Esc alle Handles frei)
//   node scripts/greifen-test.ts               → 1, 2 und 3 mit WASM, danach 3 mit fwkern (eigener Prozess)
//   node scripts/greifen-test.ts --kern=nativ  → nur 3 mit fwkern
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { type AnsichtFarben, farbeLesen, farbenAusCss, hoverArt, hoverZiel, KANTE_GRUND, KANTEN_BREITE, KOERPER_GRUND, KoerperFaerbung, STANDARD_FARBEN, TON_STAERKE } from "../src/app/ansicht/farben.ts";
import { Gizmo, type GriffArt } from "../src/app/ansicht/gizmo.ts";
import { eingabeText, eingabeVersatz, feinAnker, GRENZE_ACHSE, sperrVersatz, zugEingabe, type ZugEingabe, zugGetippt, zugRohwert, zugTasteAus, zugText, zugTippen, zugVersatz, zugZahl, type ZugAnker } from "../src/app/ansicht/zugmathe.ts";
import type { KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import type { ZugParameter } from "../src/app/ansicht/ziehen.ts";
import { warteFrist, warteRuhig } from "./zeitbudget.ts";

const kernArg = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1];
const kernArt = kernArg ?? "wasm";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ── 1. Zug-Mathe ─────────────────────────────────────────────────────────
// Nachbau des Ablaufs in ansicht2.ts (zugBewegen → zugAnwenden, Umschalt-Taste → zugFeinSetzen + zugAnwenden):
// Rohwerte entlang X in mm, wie sie zugRohwert unter dem Mauszeiger liefert
function zug(feinAmStart = false) {
  let anker: ZugAnker = { roh: V(), wert: V() };
  let fein = feinAmStart, letzt = V(), d = V();
  return {
    bewegen(x: number, frei = false) {
      letzt = V(x);
      d = zugVersatz(anker, letzt, fein, frei);
      return d.x;
    },
    umschalten(an: boolean) {
      if (fein !== an) {
        anker = feinAnker(letzt, d);
        fein = an;
      }
      d = zugVersatz(anker, letzt, fein, false);
      return d.x;
    },
  };
}

if (!kernArg) {
  await test("Grob: absolutes 1-mm-Raster, −0 wird 0", () => {
    const z = zug();
    assert.equal(z.bewegen(10.4), 10);
    assert.equal(z.bewegen(10.6), 11);
    assert.ok(Object.is(z.bewegen(-0.3), 0), "−0 statt 0");
  });

  await test("Umschalt drücken ohne Bewegung: kein Sprung, auch nicht nach 0,001 mm (10,4 → 10 bleibt 10)", () => {
    const z = zug();
    assert.equal(z.bewegen(10.4), 10);
    assert.equal(z.umschalten(true), 10);
    assert.equal(z.bewegen(10.401), 10);
  });

  await test("Umschalt loslassen: kein Sprung zurück aufs Millimeter-Raster (10,4 bleibt 10,4)", () => {
    const z = zug();
    z.bewegen(10.4);
    z.umschalten(true);
    assert.equal(z.bewegen(14.4), 10.4); // 4 mm Maus = 0,4 mm fein
    assert.equal(z.umschalten(false), 10.4);
    assert.equal(z.bewegen(14.401), 10.4);
    assert.equal(z.bewegen(15.4), 11.4); // danach wieder ganze Millimeter-Schritte ab dem sichtbaren Wert
  });

  await test("Erste Strecke nach dem Umschalten zählt schon fein (3 mm Maus → +0,3 statt +3)", () => {
    const z = zug();
    z.bewegen(10);
    z.umschalten(true);
    assert.equal(z.bewegen(13), 10.3);
  });

  await test("Ablauf wie e2e: Umschalt gleich nach dem Greifen, 10 × 0,8128 mm → 0,8", () => {
    const z = zug();
    z.umschalten(true);
    let x = 0;
    for (let i = 1; i <= 10; i++) x = z.bewegen(0.8128 * i);
    assert.equal(x, 0.8);
  });

  await test("Umschalt an/aus/an bei 10,45 (sichtbar 10): bleibt 10", () => {
    const z = zug();
    z.bewegen(10.45);
    assert.deepEqual([z.umschalten(true), z.umschalten(false), z.umschalten(true)], [10, 10, 10]);
  });

  await test("Strg = frei (ungerundet), danach zurück ins Raster", () => {
    const z = zug();
    assert.equal(z.bewegen(7.37, true), 7.37);
    assert.equal(z.bewegen(7.37), 7);
  });

  await test("Feinwerte bleiben im 0,1-Raster ohne Fließkomma-Rauschen", () => {
    const z = zug();
    z.bewegen(10);
    z.umschalten(true);
    for (let i = 1; i <= 50; i++) {
      const x = z.bewegen(10 + i * 0.73);
      assert.equal(x, Math.round(x * 10) / 10);
    }
  });

  await test("Anzeige am Cursor: „X +10,4 mm  · fein“", () => {
    assert.equal(zugText(V(10.4), { art: "x", achse: V(1), fein: true, frei: false }), "X +10,4 mm  · fein");
    assert.equal(zugText(V(3, -2), { art: "frei", normale: V(0, 0, 1), fein: false, frei: true }), "X +3  Y −2 mm  · frei");
  });

  // ── 1b. Zahl tippen während des Ziehens ─────────────────────────────────
  const tippen = (e: ZugEingabe, ...tasten: string[]) =>
    tasten.reduce((x, t) => {
      const n = zugTippen(x, t);
      assert.ok(n, `„${t}“ gehört nicht dem Zug`);
      return n;
    }, e);
  const xyz = (v: THREE.Vector3 | null) => (v ? [v.x, v.y, v.z] : null);

  await test("Pfeil X: „12,5“ → exakt 12,5 entlang X, Anzeige „X 12,5 mm“; Rücktaste bis leer gibt die Maus zurück", () => {
    let e = tippen(zugEingabe("x"), "1", "2", ",", "5");
    assert.deepEqual(xyz(eingabeVersatz(e)), [12.5, 0, 0]);
    assert.match(eingabeText(e), /^X 12,5 mm  · Enter übernimmt$/);
    e = tippen(e, "Rücktaste", "Rücktaste");
    assert.deepEqual(xyz(eingabeVersatz(e)), [12, 0, 0], "„12,“ gilt als 12");
    e = tippen(e, "Rücktaste", "Rücktaste");
    assert.equal(zugGetippt(e), false);
    assert.equal(eingabeVersatz(e), null, "leer: wieder die Maus");
    assert.equal(zugTippen(e, "Rücktaste"), e, "Rücktaste ohne Getipptes: gehört trotzdem dem Zug, ändert nichts");
    assert.equal(zugTippen(zugEingabe("z"), "Tab")?.feld, 0, "Tab am Pfeil: nichts zu wechseln, aber kein Fokussprung");
    assert.equal(zugTippen(zugEingabe("x"), "y"), null, "x/y/z am Pfeil gehen an die Tastatur");
    assert.equal(zugTippen(zugEingabe("x"), "g"), null);
  });

  await test("Minus wechselt das Vorzeichen (vorn, jederzeit), ein Dezimalzeichen, keine führende Null, „-“ allein = 0", () => {
    assert.deepEqual(xyz(eingabeVersatz(tippen(zugEingabe("y"), "-", "5"))), [0, -5, 0]);
    assert.deepEqual(xyz(eingabeVersatz(tippen(zugEingabe("y"), "5", "-"))), [0, -5, 0]);
    assert.deepEqual(xyz(eingabeVersatz(tippen(zugEingabe("y"), "5", "-", "-"))), [0, 5, 0]);
    assert.equal(tippen(zugEingabe("x"), ",", "5", ",", "2").texte[0], "0.52");
    assert.equal(tippen(zugEingabe("x"), "0", "0", "7").texte[0], "7");
    assert.equal(tippen(zugEingabe("x"), "-", "0", "3").texte[0], "-3");
    assert.match(eingabeText(tippen(zugEingabe("x"), "-", "1", ",", "5")), /^X −1,5 mm/);
    for (const t of ["", "-", ".", "-.", "-0"]) assert.ok(Object.is(zugZahl(t), 0), `„${t}“ → ${zugZahl(t)}`);
    assert.equal(zugZahl("12."), 12);
  });

  await test("Ebene XZ: erste Zahl X, Tab → Z, Umschalt+Tab zurück; z sperrt (nur Z, auch die Maus), z noch einmal löst", () => {
    let e = tippen(zugEingabe("xz"), "1", "2", ",", "5", "Tab", "3");
    assert.deepEqual(xyz(eingabeVersatz(e)), [12.5, 0, 3]);
    assert.match(eingabeText(e), /^X 12,5 mm   ▸Z 3 mm  · Enter übernimmt, Tab nächste Achse$/);
    assert.equal(tippen(e, "Umschalt+Tab").feld, 0);
    assert.equal(zugTippen(e, "y"), null, "Y liegt nicht in der XZ-Ebene");
    e = tippen(e, "z");
    assert.equal(e.sperre, "z");
    assert.deepEqual(xyz(eingabeVersatz(e)), [0, 0, 3], "gesperrt: nur Z");
    assert.match(eingabeText(e), /^Z 3 mm  · nur Z/);
    assert.deepEqual(xyz(sperrVersatz(V(4, 0, 7), e)), [0, 0, 7]);
    e = tippen(e, "z");
    assert.equal(e.sperre, null);
    assert.deepEqual(xyz(eingabeVersatz(e)), [12.5, 0, 3]);
    // Gesperrt auf eine Achse ohne Getipptes: die Maus zählt (nur ihr Anteil)
    const y = tippen(zugEingabe("frei"), "y");
    assert.deepEqual(y.achsen, ["x", "y"], "freier Zug = Bettebene");
    assert.equal(eingabeVersatz(y), null);
    assert.deepEqual(xyz(sperrVersatz(V(3, -2, 0), y)), [0, -2, 0]);
    assert.deepEqual(xyz(eingabeVersatz(tippen(zugEingabe("yz"), "4"))), [0, 4, 0], "YZ: erste Achse Y");
  });

  await test("Zug-Tasten: Ziffern über code (Umschalt+7 bleibt 7), Ziffernblock, Komma/Punkt; Strg+Z und Buchstaben nicht", () => {
    assert.equal(zugTasteAus({ key: "/", code: "Digit7", shiftKey: true }), "7");
    assert.equal(zugTasteAus({ key: "1", code: "Numpad1" }), "1");
    assert.equal(zugTasteAus({ key: ",", code: "NumpadDecimal" }), ",");
    assert.equal(zugTasteAus({ key: ".", code: "Period" }), ",");
    assert.equal(zugTasteAus({ key: "-", code: "Slash" }), "-"); // deutsches Layout: Minus auf der Slash-Taste
    assert.equal(zugTasteAus({ key: "Backspace", code: "Backspace" }), "Rücktaste");
    assert.equal(zugTasteAus({ key: "Tab", code: "Tab", shiftKey: true }), "Umschalt+Tab");
    assert.equal(zugTasteAus({ key: "Z", code: "KeyY", shiftKey: true }), "z");
    assert.equal(zugTasteAus({ key: "z", code: "KeyY", ctrlKey: true }), null, "Strg+Z ist Rückgängig");
    assert.equal(zugTasteAus({ key: "2", code: "Digit2", altKey: true }), null);
    assert.equal(zugTasteAus({ key: "g", code: "KeyG" }), null);
    assert.equal(zugTasteAus({ key: "Enter", code: "Enter" }), null, "Enter regelt die Ansicht selbst");
  });

  // ── 2. Gizmo und Achse im Blick ──────────────────────────────────────────
  const B = 1200, H = 800; // Bildgröße in px (für NDC)
  function kamera(position: Vec3, ziel: Vec3 = [0, 0, 0]) {
    const k = new THREE.PerspectiveCamera(35, B / H, 0.1, 20000);
    k.up.set(0, 0, 1);
    k.position.set(...position);
    k.lookAt(...ziel);
    k.updateMatrixWorld();
    return k;
  }
  function griffBei(g: Gizmo, k: THREE.PerspectiveCamera, px: { x: number; y: number }): { griff: GriffArt | null; strahl: THREE.Ray } {
    const r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((px.x / B) * 2 - 1, -(px.y / H) * 2 + 1), k);
    return { griff: g.treffer(r), strahl: r.ray.clone() };
  }
  const bildpunkt = (p: THREE.Vector3, k: THREE.PerspectiveCamera) => {
    const v = p.clone().project(k);
    return { x: ((v.x + 1) / 2) * B, y: ((1 - v.y) / 2) * H };
  };
  function gizmoBei(k: THREE.PerspectiveCamera, p = V()) {
    const g = new Gizmo();
    g.zeigen(p);
    g.groesseAnpassen(k);
    return g;
  }

  await test("Blick genau entlang X: kein Messwert (null statt 0) und der X-Pfeil ist nicht greifbar", () => {
    const k = kamera([300, 0, 0]);
    assert.equal(zugRohwert(new THREE.Ray(V(300), V(-1)), V(), { achse: V(1) }), null);
    const g = gizmoBei(k);
    assert.equal(g.gruppe.children[0].visible, false, "X-Pfeil sollte ausgeblendet sein");
    // um die Bildmitte (Fluchtpunkt der Achse) herum: nie der X-Pfeil – vorher Anker 0 und beim ersten Wert ~300 mm
    for (let dx = -6; dx <= 6; dx += 2) for (let dy = -6; dy <= 6; dy += 2) assert.notEqual(griffBei(g, k, { x: B / 2 + dx, y: H / 2 + dy }).griff, "x", `X-Pfeil bei ${dx}/${dy} px greifbar`);
  });

  await test("Ansicht „Oben“: Z-Pfeil in der Gizmo-Mitte nicht greifbar, X/Y-Pfeile und XY-Ebene schon", () => {
    const k = kamera([0, -0.03, 300]); // RICHTUNG oben = [0, −0,0001, 1]
    const g = gizmoBei(k);
    const s = g.gruppe.scale.x;
    for (let dx = -4; dx <= 4; dx += 2) for (let dy = -4; dy <= 4; dy += 2) assert.notEqual(griffBei(g, k, { x: B / 2 + dx, y: H / 2 + dy }).griff, "z");
    assert.equal(griffBei(g, k, bildpunkt(V(0.75 * s), k)).griff, "x");
    assert.equal(griffBei(g, k, bildpunkt(V(0, 0.75 * s), k)).griff, "y");
    assert.equal(griffBei(g, k, bildpunkt(V(0.26 * s, 0.26 * s), k)).griff, "xy");
    assert.notEqual(griffBei(g, k, bildpunkt(V(0.26 * s, 0, 0.26 * s), k)).griff, "xz", "XZ-Ebene von der Kante gesehen");
  });

  await test("Was ausgeblendet ist, ist nirgends greifbar (auch nicht an der Spitze eines Pfeils zur Kamera)", () => {
    // 7° über der X-Achse: X-Pfeil ausgeblendet (Blick·X ≈ 0,993); der Mausstrahl zur Pfeilspitze weicht um einige
    // Grad ab – mit dem Strahl als Blick war der unsichtbare Pfeil dort greifbar (1 px ≈ viele mm)
    for (const el of [5, 7, 7.5, 84, 85]) {
      const e = (el * Math.PI) / 180;
      const k = kamera([300 * Math.cos(e), -0.03, 300 * Math.sin(e)]);
      const g = gizmoBei(k);
      const halter = (g as unknown as { halter: Map<GriffArt, THREE.Object3D> }).halter;
      for (let x = B / 2 - 120; x <= B / 2 + 120; x += 2)
        for (let y = H / 2 - 120; y <= H / 2 + 120; y += 2) {
          const t = griffBei(g, k, { x, y }).griff;
          assert.ok(!t || halter.get(t)!.visible, `${t} bei ${el}° an ${x}/${y} px greifbar, aber ausgeblendet`);
        }
    }
  });

  await test("Iso-Ansicht: X-Pfeil greifbar, 10 px ziehen = mäßiger Weg (kein Sprung)", () => {
    const k = kamera([260, -340, 260]);
    const g = gizmoBei(k);
    const s = g.gruppe.scale.x;
    const a = bildpunkt(V(0.75 * s), k), b = bildpunkt(V(0.75 * s + 10), k);
    const { griff, strahl } = griffBei(g, k, a);
    assert.equal(griff, "x");
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const start = zugRohwert(strahl, V(), { achse: V(1) })!;
    const weiter = zugRohwert(griffBei(g, k, { x: a.x + ((b.x - a.x) / l) * 10, y: a.y + ((b.y - a.y) / l) * 10 }).strahl, V(), { achse: V(1) })!;
    const weg = zugVersatz({ roh: start, wert: V() }, weiter, false, true).x;
    assert.ok(weg > 0.5 && weg < 20, `10 px = ${weg} mm`);
  });

  await test("Grenze wie TransformControls: 0,99", () => assert.equal(GRENZE_ACHSE, 0.99));

  // ── 2b. Farben und Hervorhebung ──────────────────────────────────────────
  await test("Farb-Tokens lesen: Hex, rgb(), hsl(), Namen; Unlesbares (oklch, var, ohne %) gilt nicht", () => {
    assert.equal(farbeLesen("#a855f7"), 0xa855f7);
    assert.equal(farbeLesen("  #ABC "), 0xaabbcc);
    assert.equal(farbeLesen("#a855f780"), 0xa855f7);
    assert.equal(farbeLesen("rgb(168, 85, 247)"), 0xa855f7);
    assert.equal(farbeLesen("rgb(168 85 247 / 50%)"), 0xa855f7);
    assert.equal(farbeLesen("rgba(100%, 0%, 0%, 0.5)"), 0xff0000);
    assert.equal(farbeLesen("hsl(0, 100%, 50%)"), 0xff0000);
    assert.equal(farbeLesen("hsl(120deg 100% 25%)"), 0x008000);
    assert.equal(farbeLesen("RebeccaPurple"), 0x663399);
    for (const x of ["", "  ", "oklch(0.7 0.1 200)", "#12", "#12345", "rgb(1, 2)", "var(--x)", "hsl(10, 50, 50)", "keineFarbe", "rgb(a, b, c)"]) assert.equal(farbeLesen(x), null, x);
  });

  await test("farbenAusCss: --ansicht-* vor Akzent vor Standard, Umriss folgt Hover/Auswahl; tokens.css ergibt das bisherige Aussehen", () => {
    const stil = (v: Record<string, string>) => ({ getPropertyValue: (n: string) => v[n] ?? "" });
    assert.deepEqual(farbenAusCss(stil({})), STANDARD_FARBEN);
    const f = farbenAusCss(stil({ "--accent": "#ff8800", "--ansicht-hover": " #00ff00 ", "--ansicht-auswahl": "oklch(0.5 0.2 30)", "--ansicht-achse-x": "rgb(255, 0, 0)" }));
    assert.equal(f.hover, 0x00ff00);
    assert.equal(f.umrissHover, 0x00ff00, "Umriss folgt --ansicht-hover");
    assert.equal(f.auswahl, 0xff8800, "unlesbar → Akzent");
    assert.equal(f.auswahlTon, 0xff8800);
    assert.equal(f.umrissAuswahl, 0xff8800);
    assert.equal(f.hoverTon, STANDARD_FARBEN.hoverTon);
    assert.equal(f.achseX, 0xff0000);
    assert.equal(f.achseY, STANDARD_FARBEN.achseY);
    // Ohne --ansicht-*: Akzent aus tokens.css = die bisherigen festen Farben (Kanten c084fc/a855f7)
    const css = readFileSync(new URL("../src/stil/tokens.css", import.meta.url), "utf8");
    const ausTokens = farbenAusCss({ getPropertyValue: (n) => new RegExp(`${n}\\s*:\\s*([^;]+);`).exec(css)?.[1] ?? "" });
    assert.equal(ausTokens.hover, 0xc084fc);
    assert.equal(ausTokens.auswahl, 0xa855f7);
    assert.equal(ausTokens.auswahlTon, 0xa855f7);
  });

  await test("Hover meint, was ein Klick wählt: Körper-Modus ganz (jede Fläche gleich), Fläche/Kante nur im eigenen Modus, Kurven-Modus ohne Körper", () => {
    const seite = { art: "koerper", objekt: "k", flaeche: 7 }, kante = { art: "koerper", objekt: "k", kante: 3 };
    assert.deepEqual(hoverZiel("koerper", seite), { objekt: "k" });
    assert.deepEqual(hoverZiel("koerper", { ...seite, flaeche: 9 }), hoverZiel("koerper", seite), "Flächenwechsel = gleiches Ziel");
    assert.deepEqual(hoverZiel("koerper", kante), { objekt: "k" });
    assert.deepEqual(hoverZiel("flaeche", seite), { objekt: "k", flaeche: 7 });
    assert.deepEqual(hoverZiel("kante", kante), { objekt: "k", kante: 3 });
    assert.deepEqual(hoverZiel("kante", seite), { objekt: "k" }, "eine Fläche wählt im Kanten-Modus den Körper");
    assert.deepEqual(hoverZiel("kurve", seite), {});
    for (const m of ["koerper", "flaeche", "kante", "kurve"] as const) {
      assert.deepEqual(hoverZiel(m, { art: "kurve", objekt: "c" }), { objekt: "c" });
      assert.deepEqual(hoverZiel(m, { art: "region", objekt: "region:1" }), { objekt: "region:1" });
      assert.deepEqual(hoverZiel(m, { art: "bett" }), {});
    }
    assert.equal(hoverArt({ objekt: "k" }), "ganz");
    assert.equal(hoverArt({ objekt: "k", flaeche: 7 }), "flaeche");
    assert.equal(hoverArt({ objekt: "k", kante: 3 }), "kante");
    assert.equal(hoverArt({}), null);
  });

  // Körper mit n Flächen zu je einem Dreieck (eigene Eckpunkte wie im Kern-Netz); hochladen() = was three.js nach dem
  // Hochladen ruft (onUpload), version zählt jedes Anmelden zum Hochladen (needsUpdate)
  function faerbungMit(n: number) {
    const farben = new THREE.BufferAttribute(new Float32Array(n * 9), 3);
    const material = new THREE.MeshStandardMaterial({ vertexColors: true });
    const kanten = new LineMaterial({ color: KANTE_GRUND, linewidth: KANTEN_BREITE.grund });
    const bereiche = new Map<number, [number, number]>();
    for (let t = 1; t <= n; t++) bereiche.set(t, [(t - 1) * 3, t * 3]);
    const f = new KoerperFaerbung({ material, farben, kanten, bereiche });
    let uploads = 0;
    f.hochgeladen = () => void uploads++;
    f.setzen(null, {}, STANDARD_FARBEN, 0);
    const hochladen = () => farben.onUploadCallback();
    hochladen(); // erstes Zeichnen
    const farbe = (t: number) => [...(farben.array as Float32Array).slice((t - 1) * 9, (t - 1) * 9 + 3)];
    return { f, farben, material, kanten, hochladen, farbe, uploads: () => uploads };
  }
  const lin = (hex: number) => new THREE.Color(hex).toArray();
  const naheFarbe = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]) < 1e-6);

  await test("Hover als Ganzes über einem Körper mit 5000 Flächen: kein Puffer-Upload, nur Uniforms (Ton = Grund → Hover-Ton zu 50 %)", () => {
    const { f, farben, material, kanten } = faerbungMit(5000);
    const v0 = farben.version;
    // wie die Ansicht: je Mausstelle das Hover-Ziel; nur ein neues Ziel färbt
    let ziel = "", gefaerbt = 0;
    for (let t = 1; t <= 5000; t++) {
      const h = JSON.stringify(hoverZiel("koerper", { art: "koerper", objekt: "k", flaeche: t }));
      if (h === ziel) continue;
      ziel = h;
      gefaerbt++;
      f.setzen("hover", {}, STANDARD_FARBEN, 0);
    }
    assert.equal(gefaerbt, 1);
    for (let i = 0; i < 5000; i++) f.setzen("hover", {}, STANDARD_FARBEN, 0); // auch wiederholtes Setzen lädt nichts
    assert.equal(farben.version, v0, "Farbpuffer zum Hochladen angemeldet");
    const ist = new THREE.Color(KOERPER_GRUND).multiply(material.color), soll = new THREE.Color(KOERPER_GRUND).lerp(new THREE.Color(STANDARD_FARBEN.hoverTon), TON_STAERKE.hover.anteil);
    assert.ok(naheFarbe(ist.toArray(), soll.toArray()), `Grund·Faktor ${ist.toArray()} ≠ ${soll.toArray()}`);
    assert.ok(material.emissive.r > 0 && material.emissive.b > 0, "leuchtet als Ganzes");
    assert.equal(kanten.color.getHex(), STANDARD_FARBEN.hover);
    assert.equal(kanten.linewidth, KANTEN_BREITE.hover);
    f.setzen("auswahl", {}, STANDARD_FARBEN, 0);
    const ausw = new THREE.Color(KOERPER_GRUND).multiply(material.color), sollAusw = new THREE.Color(KOERPER_GRUND).lerp(new THREE.Color(STANDARD_FARBEN.auswahlTon), TON_STAERKE.auswahl.anteil);
    assert.ok(naheFarbe(ausw.toArray(), sollAusw.toArray()));
    assert.equal(kanten.color.getHex(), STANDARD_FARBEN.auswahl);
    assert.equal(kanten.linewidth, KANTEN_BREITE.auswahl);
    f.setzen(null, {}, STANDARD_FARBEN, 0);
    assert.deepEqual(material.color.toArray(), [1, 1, 1]);
    assert.deepEqual(material.emissive.toArray(), [0, 0, 0]);
    assert.equal(kanten.color.getHex(), KANTE_GRUND);
    assert.equal(kanten.linewidth, KANTEN_BREITE.grund);
    assert.equal(farben.version, v0, "Auswahl und zurück: ebenfalls kein Upload");
  });

  await test("Flächen-Modus: ein Flächenwechsel lädt nur die zwei betroffenen Bereiche; mehrere Wechsel vor dem Bild sammeln sich; viele Flächen = ganzer Puffer", () => {
    const { f, farben, hochladen, farbe } = faerbungMit(5000);
    const F = STANDARD_FARBEN;
    const bereiche = () => farben.updateRanges.map((r) => `${r.start}+${r.count}`).sort();
    const v0 = farben.version;
    f.setzen(null, { hover: 10 }, F, 0);
    assert.equal(farben.version, v0 + 1);
    assert.deepEqual(bereiche(), ["81+9"]);
    assert.ok(naheFarbe(farbe(10), lin(F.hoverTon)) && naheFarbe(farbe(11), lin(KOERPER_GRUND)));
    hochladen();
    assert.deepEqual(farben.updateRanges, [], "nach dem Hochladen erledigt");
    f.setzen(null, { hover: 11 }, F, 0);
    assert.deepEqual(bereiche(), ["81+9", "90+9"], "alte Fläche zurück, neue getönt");
    assert.ok(naheFarbe(farbe(10), lin(KOERPER_GRUND)) && naheFarbe(farbe(11), lin(F.hoverTon)));
    hochladen();
    f.setzen(null, { hover: 12 }, F, 0);
    f.setzen(null, { hover: 13 }, F, 0); // zwei Wechsel vor dem nächsten Bild: alle Bereiche bleiben angemeldet
    assert.deepEqual([...new Set(bereiche())].sort(), ["108+9", "90+9", "99+9"]);
    hochladen();
    const gewaehlt = new Set(Array.from({ length: 100 }, (_, i) => i + 1));
    f.setzen(null, { gewaehlt, hover: 13 }, F, 0);
    assert.deepEqual(farben.updateRanges, [], "viele Flächen: ganzer Puffer");
    f.setzen(null, { gewaehlt, hover: 200 }, F, 0); // vor dem Hochladen: darf den ganzen Puffer nicht verkürzen
    assert.deepEqual(farben.updateRanges, [], "ganzer Puffer steht noch an");
    hochladen();
    assert.ok(naheFarbe(farbe(1), lin(F.auswahlTon)) && naheFarbe(farbe(13), lin(F.auswahlTon)) && naheFarbe(farbe(200), lin(F.hoverTon)) && naheFarbe(farbe(300), lin(KOERPER_GRUND)));
    const v1 = farben.version;
    f.setzen(null, { gewaehlt, hover: 200 }, F, 0);
    assert.equal(farben.version, v1, "gleiche Färbung lädt nichts");
    // neue Farbtabelle (farbenSetzen): getönte Flächen werden umgefärbt …
    const F2: AnsichtFarben = { ...F, auswahlTon: 0x00ff00 };
    f.setzen(null, { gewaehlt, hover: 200 }, F2, 1);
    assert.equal(farben.version, v1 + 1);
    assert.ok(naheFarbe(farbe(1), lin(0x00ff00)));
    // … ein Körper ohne getönte Flächen lädt dafür nichts hoch
    const ohne = faerbungMit(10);
    const v2 = ohne.farben.version;
    ohne.f.setzen("hover", {}, F2, 1);
    assert.equal(ohne.farben.version, v2);
  });

  await test("Gizmo und Tokens: farbenSetzen färbt Pfeile und Ebenen-Griffe (Farbe der Normalen), der überfahrene Griff nimmt griffAktiv", () => {
    const g = new Gizmo();
    const farbe = (art: GriffArt) => ((g as unknown as { griffe: Map<GriffArt, THREE.Mesh[]> }).griffe.get(art)![0].material as THREE.MeshBasicMaterial).color.getHex();
    assert.equal(farbe("x"), STANDARD_FARBEN.achseX);
    g.farbenSetzen({ achseX: 0x112233, achseY: 0x445566, achseZ: 0x778899, griffAktiv: 0xabcdef });
    assert.deepEqual([farbe("x"), farbe("y"), farbe("z"), farbe("xy"), farbe("xz"), farbe("yz")], [0x112233, 0x445566, 0x778899, 0x778899, 0x445566, 0x112233]);
    g.hervorheben("y", null);
    assert.equal(farbe("y"), 0xabcdef);
    assert.equal(farbe("x"), 0x112233);
    g.hervorheben(null, null);
    assert.equal(farbe("y"), 0x445566);
    g.entsorgen();
  });
}

// ── 3. transform.ts gegen den Kern ──────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const { k, kernSetzen, rueckgaengig, uebernehmen, wiederholen, zustand } = await import("../src/app/zustand.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { aktiv, anforderung, antworten, meldung, starten } = await import("../src/befehle/rahmen.ts");
type Antwort = Parameters<typeof antworten>[0];
const { mitObjekt } = await import("../src/szene/szene.ts");
const { anwenden, matMal, verschiebung } = await import("../src/werkzeuge/mathe.ts");
kernSetzen(await kernLaden());
katalogAnmelden();
(await import("../src/werkzeuge/grundwerkzeuge.ts")).grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
const { transformAnmelden, verschiebenUebernehmen } = await import("../src/werkzeuge/transform.ts");
transformAnmelden();
console.log(`Kern: ${kernArt}`);

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// Frist zählt nur eigene Wartezeit (warteFrist): unter Last verlängert sie sich um die Zeit, die der Prozess nicht drankam
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 5000): Promise<T> {
  const frist = warteFrist(ms);
  for (;;) {
    const v = f();
    if (v) return v;
    if (frist.abgelaufen()) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function bedienen(id: string, ...antworten_: Antwort[]) {
  meldung.value = null;
  const lauf = starten(id);
  for (const a of antworten_) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  await lauf;
  const m = meldung.peek() as { text: string; art: string } | null;
  if (m?.art === "fehler") throw new Error(`${id}: ${m.text}`);
  assert.equal(aktiv.value, null, `${id} läuft noch`);
}
const klick = (p: Vec3): Antwort => ({ art: "punkt", punkt: { p } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const objekte = () => [...zustand.value.szene.objekte.values()];
const objekt = (id: string) => zustand.value.szene.objekte.get(id)!;
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: ids, teile: [] } }, true);
const nahe = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;
const nahe3 = (a: readonly number[], b: readonly number[], tol = 1e-6) => a.every((x, i) => nahe(x, b[i], tol));
const handle = (id: string) => (objekt(id) as { handle: number }).handle;
const kurvenMin = async (id: string) => (await k().anfrage("info", { handle: handle(id) })).min;
const lageVon = (id: string) => (objekt(id) as { platzierung: Matrix4 }).platzierung.slice(12, 15);
// Freie Kurve (Rechteck 10 × 10 am Ursprung) – inzwischen zeichnet „Rechteck“ in Skizzen; der Einback-Weg gilt weiter
// für freie Kurven (Import, alte Projekte)
async function freiesRechteck(): Promise<string> {
  const h = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], geschlossen: true } })).kurve;
  const id = `frei${objekte().length}`;
  const o = { id, name: "Rechteck 1", art: "kurve" as const, handle: h, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 } };
  uebernehmen("Kurve", { szene: mitObjekt(zustand.value.szene, o), auswahl: { objekte: [id], teile: [] } });
  return id;
}

// Drehung um X (dann um Y) als Spaltenmatrix wie three.js, Verschiebung in 12..14
function gedreht(ax: number, ay: number, t: Vec3): Matrix4 {
  const m = new THREE.Matrix4().makeRotationY(ay).multiply(new THREE.Matrix4().makeRotationX(ax)).setPosition(...t);
  return m.toArray() as Matrix4;
}

await test(`[${kernArt}] Auf Bett: Kugel r 10, um 45° gekippt und angehoben → Unterseite exakt Z = 0`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.kugel", klick([0, 0, 0]), tippen(10));
  const [o] = objekte();
  uebernehmen("Kippen", { szene: mitObjekt(zustand.value.szene, { ...o, platzierung: gedreht(Math.PI / 4, 0, [5, -3, 30]) } as typeof o), auswahl: { objekte: [o.id], teile: [] } });
  await bedienen("transform.aufBett");
  // Wahrheit unabhängig vom Hüllquader: Kugelmitte in Weltlage minus Radius
  const mitte = anwenden((objekt(o.id) as { platzierung: Matrix4 }).platzierung, [0, 0, 0]);
  assert.ok(nahe(mitte[2] - 10, 0), `Unterseite bei Z = ${mitte[2] - 10} (vorher schwebte sie 4,142 mm)`);
  assert.ok(nahe(mitte[0], 5) && nahe(mitte[1], -3), "nur Z ändert sich");
});

await test(`[${kernArt}] Auf Bett: gedrehter Quader → tiefste Ecke exakt Z = 0`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(20, 10), tippen(5));
  const [o] = objekte();
  uebernehmen("Drehen", { szene: mitObjekt(zustand.value.szene, { ...o, platzierung: gedreht(0.5, 0.3, [0, 0, 40]) } as typeof o), auswahl: { objekte: [o.id], teile: [] } });
  await bedienen("transform.aufBett");
  const i = await k().anfrage("info", { handle: handle(o.id) });
  const m = (objekt(o.id) as { platzierung: Matrix4 }).platzierung;
  let minZ = Infinity;
  for (let e = 0; e < 8; e++) minZ = Math.min(minZ, anwenden(m, [e & 1 ? i.max[0] : i.min[0], e & 2 ? i.max[1] : i.min[1], e & 4 ? i.max[2] : i.min[2]])[2]);
  assert.ok(nahe(minZ, 0), `tiefste Ecke bei Z = ${minZ}`);
});

let kurve = "", quader = "";
await test(`[${kernArt}] Zwei schnelle Kurvenzüge (der zweite vor dem Einbacken des ersten): beide kommen an`, async () => {
  await bedienen("datei.neu");
  kurve = await freiesRechteck();
  const min0 = await kurvenMin(kurve);
  const ergebnis = await Promise.all([verschiebenUebernehmen([kurve], [10, 0, 0]), verschiebenUebernehmen([kurve], [0, 5, 0])]);
  assert.deepEqual(ergebnis, [true, true]);
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 10, min0[1] + 5, min0[2]]), "Y+5 ging verloren");
  rueckgaengig(); // je Zug ein Schritt
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 10, min0[1], min0[2]]));
  wiederholen();
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 10, min0[1] + 5, min0[2]]));
});

await test(`[${kernArt}] Körper und Kurve zusammen, zwei schnelle Züge: Körper +1/+2, Kurve +1/+2`, async () => {
  await bedienen("koerper.quader", klick([40, 0, 0]), tippen(10, 10), tippen(5));
  quader = objekte().find((o) => o.art === "koerper")!.id;
  const min0 = await kurvenMin(kurve), lage0 = lageVon(quader);
  const ergebnis = await Promise.all([verschiebenUebernehmen([quader, kurve], [1, 0, 0]), verschiebenUebernehmen([quader, kurve], [0, 2, 0])]);
  assert.deepEqual(ergebnis, [true, true]);
  assert.ok(nahe3(lageVon(quader), [lage0[0] + 1, lage0[1] + 2, lage0[2]]), `Körper bei ${lageVon(quader)}`);
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 1, min0[1] + 2, min0[2]]));
});

await test(`[${kernArt}] Auswahländerung während des Einbackens verwirft den Zug nicht`, async () => {
  waehlen([kurve]);
  const min0 = await kurvenMin(kurve);
  const zug = verschiebenUebernehmen([kurve], [3, 0, 0]);
  waehlen([quader]); // Klick ins Leere/auf einen anderen Körper, solange der Kern noch rechnet
  assert.equal(await zug, true);
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 3, min0[1], min0[2]]));
  assert.deepEqual(zustand.value.auswahl.objekte, [quader], "die neuere Auswahl gilt");
});

await test(`[${kernArt}] Rückgängig während des Einbackens: Zug und der dahinter eingereihte verfallen, Wiederholen bleibt`, async () => {
  const vorher = zustand.value;
  const min0 = await kurvenMin(kurve);
  const z1 = verschiebenUebernehmen([kurve], [5, 0, 0]);
  const z2 = verschiebenUebernehmen([kurve], [0, 5, 0]);
  meldung.value = null;
  assert.equal(rueckgaengig(), true); // Szene ändert sich unter den Zügen
  assert.deepEqual(await Promise.all([z1, z2]), [false, false]);
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /verworfen/);
  assert.equal(wiederholen(), true, "Wiederholen ging verloren");
  assert.equal(zustand.value.szene, vorher.szene);
  assert.ok(nahe3(await kurvenMin(kurve), min0));
  // die Reihe ist danach wieder frei
  assert.equal(await verschiebenUebernehmen([kurve], [1, 0, 0]), true);
});

await test(`[${kernArt}] Körper allein übernimmt synchron (die Ansicht verlässt sich darauf)`, async () => {
  const lage0 = lageVon(quader);
  const zug = verschiebenUebernehmen([quader], [0, 0, 2]);
  assert.ok(nahe3(lageVon(quader), [lage0[0], lage0[1], lage0[2] + 2]), "nicht im selben Aufruf übernommen");
  assert.equal(await zug, true);
  // auch direkt nach einer Kurven-Reihe
  await verschiebenUebernehmen([kurve], [1, 0, 0]);
  const zug2 = verschiebenUebernehmen([quader], [0, 0, -2]);
  assert.ok(nahe3(lageVon(quader), lage0));
  assert.equal(await zug2, true);
  assert.deepEqual(verschiebung([1, 2, 3]).slice(12, 15), [1, 2, 3]); // Spaltenmatrix wie three.js
});

// ── 4. Aufs Bett, Größe in Weltlage (den Druck-Check-Knopf gibt es seit 0.8.6 nicht mehr) ──────────────
const { netzPruefen } = await import("./netzpruefung.ts");
const { achsenparallel, eckenHuelle, netzHuelle } = await import("../src/app/ansicht/bindung2.ts");
const platz = (id: string) => (objekt(id) as { platzierung: Matrix4 }).platzierung;
const setzen = (id: string, platzierung: Matrix4, name = "Platzieren") => {
  const o = objekt(id);
  uebernehmen(name, { szene: mitObjekt(zustand.value.szene, { ...o, platzierung } as typeof o), auswahl: { objekte: [id], teile: [] } });
};
// Unterste Stelle des Export-Netzes in Weltlage (das Netz liegt höchstens um die Sehnentoleranz innerhalb des Körpers)
const netzBoden = async (id: string) => (await netzPruefen(k(), handle(id), platz(id))).min[2];

await test(`[${kernArt}] Aufs Bett: gedrehter Zylinder (r 8, h 30) liegt nach „Auf Bett legen“ exakt auf – z_min = 0 ± 1e-6, analytisch`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(8), tippen(30));
  const [o] = objekte();
  for (const [ax, ay] of [[0.7, 0.4], [Math.PI / 2, 0], [2.5, -1.1]]) {
    setzen(o.id, gedreht(ax, ay, [5, -3, 30]), "Drehen");
    await bedienen("transform.aufBett");
    // Grundkreis-Mitte c = Verschiebung, Achse a = dritte Spalte; tiefster Punkt: tiefere Kreismitte − r·√(1 − a_z²)
    const m = platz(o.id);
    const zMin = Math.min(m[14], m[14] + 30 * m[10]) - 8 * Math.sqrt(Math.max(0, 1 - m[10] * m[10]));
    assert.ok(Math.abs(zMin) <= 1e-6, `${ax}/${ay}: z_min = ${zMin}`);
    assert.ok(nahe(m[12], 5, 1e-12) && nahe(m[13], -3, 1e-12), "nur Z ändert sich");
  }
});

await test(`[${kernArt}] Aufs Bett: Quader auf z = 5 → genau 0 (≤ 1e-9); noch einmal → kein Schritt, nur „Liegt schon auf dem Boden“`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(20, 10), tippen(5));
  const [o] = objekte();
  setzen(o.id, matMal(verschiebung([0, 0, 5]), platz(o.id)), "Heben");
  await bedienen("transform.aufBett");
  const i = await k().anfrage("info", { handle: handle(o.id) });
  assert.ok(Math.abs(anwenden(platz(o.id), i.min)[2]) <= 1e-9, `min z = ${anwenden(platz(o.id), i.min)[2]}`);
  const vorher = zustand.value;
  await bedienen("transform.aufBett");
  assert.equal(zustand.value, vorher, "kein neuer Schritt");
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /schon auf dem Boden/);
});

await test(`[${kernArt}] Auf Bett legen: liegender Zylinder r 40 (gekippt, leicht schräg) liegt exakt auf – das Netz berührt z = 0; 0,5 mm darüber oder darunter sichtbar`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(40), tippen(150));
  const [o] = objekte();
  setzen(o.id, gedreht(Math.PI / 2 + 0.013, 0, [0, 0, 60]), "Kippen");
  await bedienen("transform.aufBett");
  // Sehnentoleranz des Export-Netzes (Zylinder r 40): das Netz liegt höchstens so viel über dem exakten Körper
  const toleranz = (await k().anfrage("tessellieren", { handle: handle(o.id), qualitaet: "export" })).toleranz;
  const boden = await netzBoden(o.id);
  assert.ok(boden >= -1e-6 && boden <= toleranz + 1e-6, `exakt aufliegend: Netz-Boden ${boden} (Toleranz ${toleranz})`);
  for (const dz of [0.5, -0.5]) {
    setzen(o.id, matMal(verschiebung([0, 0, dz]), platz(o.id)));
    const b = await netzBoden(o.id);
    assert.ok(Math.abs(b - dz) <= toleranz + 1e-6, `dz = ${dz}: Netz-Boden ${b}`);
    setzen(o.id, matMal(verschiebung([0, 0, -dz]), platz(o.id)));
  }
});

await test(`[${kernArt}] Größe in Weltlage (Eigenschaften): Umdrehen exakt und nie negativ; Rückfall Netz-Hülle schräg auf die Sehnentoleranz genau, Eckenhülle zu groß`, async () => {
  const info = { min: [0, 0, 0] as Vec3, max: [20, 10, 5] as Vec3 };
  const um = gedreht(Math.PI, 0, [3, 4, 5]); // Drucklage: 180° um X
  assert.equal(achsenparallel(um), true);
  assert.equal(achsenparallel(gedreht(Math.PI / 2, Math.PI / 2, [0, 0, 0])), true);
  assert.equal(achsenparallel(gedreht(0.7, 0.4, [0, 0, 0])), false);
  const h = eckenHuelle(info, um);
  assert.ok(nahe3([h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]], [20, 10, 5], 1e-12), JSON.stringify(h));
  // bisher (zwei Ecken einzeln abgebildet): negative Größen
  assert.ok(anwenden(um, info.max)[1] - anwenden(um, info.min)[1] < 0);
  // Zylinder r 8, h 30 schräg: exakte Ausdehnung je Achse = h·|a_i| + 2r·√(1 − a_i²)
  await bedienen("datei.neu");
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(8), tippen(30));
  const [o] = objekte();
  const schraeg = gedreht(0.7, 0.4, [10, 20, 30]);
  const netz = await k().anfrage("tessellieren", { handle: handle(o.id), qualitaet: "anzeige" });
  const g = netzHuelle(netz.positionen, schraeg)!;
  const ecken = eckenHuelle((await k().anfrage("info", { handle: handle(o.id) })) as { min: Vec3; max: Vec3 }, schraeg);
  for (let i = 0; i < 3; i++) {
    const soll = 30 * Math.abs(schraeg[8 + i]) + 16 * Math.sqrt(1 - schraeg[8 + i] ** 2);
    const ist = g.max[i] - g.min[i];
    assert.ok(ist <= soll + 1e-4 && ist >= soll - 2 * netz.toleranz - 1e-4, `Achse ${i}: Netz ${ist}, exakt ${soll}, Toleranz ${netz.toleranz}`);
    assert.ok(ecken.max[i] - ecken.min[i] >= soll - 1e-9, "Eckenhülle ist nie zu klein");
  }
  assert.ok([0, 1, 2].some((i) => ecken.max[i] - ecken.min[i] > g.max[i] - g.min[i] + 1), "Eckenhülle wäre hier deutlich zu groß");
  assert.equal(netzHuelle(new Float32Array(0), schraeg), null);
});

// Regression: gleichmäßig skalierte Platzierung – Netz-Toleranz und Größe in Weltlage
const skaliert = new THREE.Matrix4().makeTranslation(0, 0, 120).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).multiply(new THREE.Matrix4().makeRotationZ(0.094)).multiply(new THREE.Matrix4().makeScale(30, 30, 30)).toArray() as Matrix4;

await test(`[${kernArt}] Zylinder r 4 × 30 (gleichmäßig skaliert) exakt abgelegt – das Netz berührt z = 0 (Toleranz mitskaliert)`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(4), tippen(5));
  const [o] = objekte();
  setzen(o.id, skaliert, "Skalieren");
  await bedienen("transform.aufBett");
  const toleranz = 30 * (await k().anfrage("tessellieren", { handle: handle(o.id), qualitaet: "export" })).toleranz;
  const boden = await netzBoden(o.id);
  assert.ok(boden >= -1e-6 && boden <= toleranz + 1e-6, `Netz-Boden ${boden} (Toleranz × 30 = ${toleranz})`);
});

await test(`[${kernArt}] Größe in Weltlage schräg und skaliert exakt (240 × 150 × 240), nicht aus dem Netz`, async () => {
  const { exakteWeltHuelle } = await import("../src/app/ansicht/bindung2.ts");
  await bedienen("datei.neu");
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(4), tippen(5));
  const [o] = objekte();
  const h = (await exakteWeltHuelle(handle(o.id), skaliert))!;
  assert.ok(nahe3([h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]], [240, 150, 240], 1e-6), JSON.stringify(h));
  // r 8, h 30 schräg (ohne Skalierung): exakt = h·|a_i| + 2r·√(1 − a_i²)
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(8), tippen(30));
  const z = objekte().find((x) => x.id !== o.id)!;
  const schraeg = gedreht(0.7, 0.4, [10, 20, 30]);
  const g = (await exakteWeltHuelle(handle(z.id), schraeg))!;
  for (let i = 0; i < 3; i++) assert.ok(nahe(g.max[i] - g.min[i], 30 * Math.abs(schraeg[8 + i]) + 16 * Math.sqrt(1 - schraeg[8 + i] ** 2), 1e-6), `Achse ${i}`);
  assert.equal(await exakteWeltHuelle(handle(z.id), schraeg), g, "gemerkt: kein zweiter Kernaufruf");
});

// ── 5. Zug-Automat im Rahmen, G/Umschalt+D/Kopie, Vorschau-Liste ────────────────────────────────────────────
const Z = await import("../src/app/ansicht/ziehen.ts");
const H = await import("../src/app/hilfen.ts");
const { befehl, befehlAnmelden } = await import("../src/befehle/register.ts");
const { abbrechen, belegteHandles, getippt } = await import("../src/befehle/rahmen.ts");
const { aufraeumenPlanen, offeneAnfragen, schrittName } = await import("../src/app/zustand.ts");
const { batch } = await import("@preact/signals");
// Bis der Katalog-Eintrag (Patch-Zeile katalog.ts) da ist, meldet der Test den internen Befehl selbst an
if (!befehl(Z.ZIEHEN_ID)) befehlAnmelden({ id: Z.ZIEHEN_ID, name: "Ziehen", suchbegriffe: [], gruppe: "transform", typ: "werkzeug", kategorie: "bearbeiten", symbol: "✥", beschreibung: "Ziehen (Test)", nichtInLeiste: true, intern: true });
Z.ziehenAnmelden();
// Kern-Anfragen mitzählen (Vorschau beim Ziehen: kein Kern je Mausbewegung)
const anfragen: string[] = [];
{
  const roh = k();
  kernSetzen({ anfrage: (art, daten, o) => (anfragen.push(art), roh.anfrage(art, daten, o)) } as KernV2);
}
const ziehenStarten = (p: ZugParameter) => starten(Z.ZIEHEN_ID, { parameter: p });
const frage = () => anforderung.value!;
const punktBei = (p: Vec3, extra: { fein?: boolean; frei?: boolean } = {}): Antwort => ({ art: "punkt", punkt: { p, roh: p, ...extra } });
const vorschauFrei = () => H.vorschauBewegung.value === null && H.vorschauListe.value.length === 0 && H.vorschauAuswahl.value === null && H.zugAnzeige.value === null;
async function handlesNachAufraeumen(): Promise<number> {
  // Ruhe herstellen, Aufräumen anstoßen und abwarten: eine ausgelastete Oberfläche versucht es nach 50 ms noch einmal, daher
  // 60 ms ohne offene Anfrage (gezählt wie in warteFrist: nur eigene Wartezeit, unter Last länger)
  await warteRuhig(() => offeneAnfragen() === 0 && !aktiv.value, 10, "Ruhe vor dem Aufräumen");
  aufraeumenPlanen();
  await warteRuhig(() => offeneAnfragen() === 0, 60, "Aufräumen");
  return (await k().anfrage("status", {})).handles;
}

if (!kernArg) {
  await test("Relatives Raster – Basis 0,3 + Maus 10,6 → 10; Raster 5 → 10, fein → 0,5er-Schritte; frei ungerundet", () => {
    const anker = { roh: V(), wert: V() };
    assert.equal(Z.versatz(anker, V(10.6 - 0.3), false, false, 1).x, 10);
    assert.equal(Z.versatz(anker, V(12.4), false, false, 5).x, 10);
    assert.equal(Z.versatz(anker, V(12.4), true, false, 5).x, 1); // 1,24 auf 0,5 → 1
    assert.equal(Z.versatz(anker, V(13.4), true, false, 5).x, 1.5);
    assert.equal(Z.versatz(anker, V(12.37), false, true, 5).x, 12.37);
    // wie zugmathe.zugVersatz bei Raster 1 (der bisherige Zug)
    for (const [roh, fein, frei] of [[3.37, false, false], [3.37, true, false], [-2.6, false, false], [7.77, false, true]] as const)
      assert.deepEqual(Z.versatz(anker, V(roh), fein, frei, 1).toArray(), zugVersatz(anker, V(roh), fein, frei).toArray());
  });

  await test("Zugebene – Iso waagrecht; Vorne XZ; Rechts YZ; 15° Höhe noch senkrecht, 25° waagrecht; ohne Blick waagrecht", () => {
    const n = (b: Vec3 | null) => Z.zugEbeneFuer(b, [1, 2, 3]).normale;
    assert.deepEqual(n([1, -1.3, 1]), [0, 0, 1]);
    assert.deepEqual(n([0, -1, 0]), [0, 1, 0]);
    assert.deepEqual(n([1, 0, 0]), [1, 0, 0]);
    const grad = (g: number, um: "x" | "y"): Vec3 => (um === "y" ? [0, -Math.cos((g * Math.PI) / 180), Math.sin((g * Math.PI) / 180)] : [Math.cos((g * Math.PI) / 180), 0, Math.sin((g * Math.PI) / 180)]);
    assert.deepEqual(n(grad(15, "y")), [0, 1, 0]);
    assert.deepEqual(n(grad(15, "x")), [1, 0, 0]);
    assert.deepEqual(n(grad(25, "y")), [0, 0, 1]);
    assert.deepEqual(n(null), [0, 0, 1]);
    assert.deepEqual(Z.zugEbeneFuer([0, -1, 0], [1, 2, 3]).ursprung, [1, 2, 3]);
    assert.equal(Z.dominanteAchse(V(1, -4, 2), ["x", "y", "z"]), 1);
    assert.equal(Z.dominanteAchse(V(2, 2, 0), ["x", "y"]), 0); // Gleichstand: das erste Feld
    assert.deepEqual(Z.ebenenAchsen([0, 1, 0]), ["x", "z"]);
  });
}

let zq = "";
const lageM = (id: string) => (objekt(id) as { platzierung: Matrix4 }).platzierung;

await test(`[${kernArt}] transform.ziehen: erste Frage synchron, Vorschau ohne Kern, Punkt (50,10,10) bei Basis (20,10,10) → exakt T(30,0,0)·M0, ein Schritt samt Auswahl`, async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(20, 20), tippen(10));
  zq = objekte()[0].id;
  const m0 = gedreht(0.3, 0.2, [5, -7, 2]);
  setzen(zq, m0);
  waehlen([]);
  const vorher = zustand.value;
  const lauf = ziehenStarten({ ids: [zq], basis: [20, 10, 10] });
  const f = anforderung.value;
  assert.ok(f?.zug && f.zugEbene && f.punkt && aktiv.value?.id === Z.ZIEHEN_ID, "erste Frage steht synchron nach starten");
  assert.deepEqual(f.zugEbene.normale, [0, 0, 1], "ohne Ansicht: waagrecht");
  const n0 = anfragen.length;
  f.beiBewegung!({ p: [27.3, 10, 10], roh: [27.3, 10, 10] });
  f.beiBewegung!({ p: [28.6, 13.2, 10], roh: [28.6, 13.2, 10] });
  assert.deepEqual(H.vorschauBewegung.value, { ids: [zq], matrix: verschiebung([9, 3, 0]) });
  assert.deepEqual(H.vorschauAuswahl.value, [zq], "wirkt schon gewählt");
  assert.match(H.zugAnzeige.value!.text, /X \+9 {2}Y \+3 mm/);
  assert.equal(anfragen.length, n0, "keine Kern-Anfrage je Mausbewegung");
  antworten(punktBei([50, 10, 10]));
  await lauf;
  assert.deepEqual(lageM(zq), matMal(verschiebung([30, 0, 0]), m0));
  assert.deepEqual(zustand.value.auswahl.objekte, [zq]);
  assert.equal(schrittName.value.zurueck, "Verschieben 30 / 0 / 0");
  assert.ok(vorschauFrei(), "Vorschau, Auswahl-Vorschau und Anzeige geräumt");
  rueckgaengig();
  assert.equal(zustand.value, vorher, "ein Schritt: Lage und Auswahl zurück");
  wiederholen();
});

await test(`[${kernArt}] transform.ziehen: „z“ + 7 getippt → nur m[14] + 7; abbrechen → Zustand identisch, kein Schritt; Umschalt-Folge im 0,1-Raster ohne Sprung`, async () => {
  const m1 = lageM(zq);
  const lauf = ziehenStarten({ ids: [zq], basis: [20, 10, 10] });
  antworten({ art: "achse", achse: "z" });
  const f = await warteAuf(() => anforderung.value?.achse && anforderung.value, "Frage mit Achse");
  assert.deepEqual(f.felder.map((x) => x.name), ["Z"]);
  assert.match(f.hinweis, /entlang Z/);
  antworten(tippen(7));
  await lauf;
  const m2 = lageM(zq);
  assert.equal(m2[14], m1[14] + 7);
  assert.deepEqual(m2.filter((_, i) => i !== 14), m1.filter((_, i) => i !== 14));
  // Abbrechen
  const vorher = zustand.value, titel = schrittName.value.zurueck;
  const lauf2 = ziehenStarten({ ids: [zq], basis: [20, 10, 10] });
  frage().beiBewegung!({ p: [35, 10, 10], roh: [35, 10, 10] });
  abbrechen("nutzer");
  assert.equal((await lauf2).status, "abgebrochen");
  assert.equal(zustand.value, vorher);
  assert.equal(schrittName.value.zurueck, titel);
  assert.ok(vorschauFrei());
  // Umschalt: ab dem Umschalten 1/10 der Mausstrecke im 0,1-Raster, verankert am sichtbaren Wert
  const lauf3 = ziehenStarten({ ids: [zq], basis: [20, 10, 10] });
  const f3 = frage();
  f3.beiBewegung!({ p: [23.37, 10, 10], roh: [23.37, 10, 10] });
  assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([3, 0, 0]));
  f3.beiBewegung!({ p: [23.37, 10, 10], roh: [23.37, 10, 10], fein: true }); // nur Umschalt gedrückt: kein Sprung
  assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([3, 0, 0]));
  f3.beiBewegung!({ p: [24.21, 10, 10], roh: [24.21, 10, 10], fein: true });
  assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([3.1, 0, 0]));
  assert.match(H.zugAnzeige.value!.text, /fein/);
  const m3 = lageM(zq);
  antworten(punktBei([27, 10, 10], { fein: true }));
  await lauf3;
  assert.deepEqual(lageM(zq), matMal(verschiebung([3.4, 0, 0]), m3));
});

await test(`[${kernArt}] Zug-Automat: getippt wartet das Loslassen nicht ab – ein Klick übernimmt exakt den getippten Wert; Griff-Klick = Zahlenmodus (Feld Z)`, async () => {
  const m0 = lageM(zq);
  const lauf = ziehenStarten({ ids: [zq], basis: [20, 10, 10] });
  const f = frage();
  f.beiBewegung!({ p: [31.6, 18.2, 10], roh: [31.6, 18.2, 10] });
  assert.equal(f.feldStart!(), 0, "dominant: X");
  f.beiEingabe!([12.5, null, null]);
  assert.equal(getippt.value, true);
  assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([12.5, 0, 0]));
  assert.ok(H.zugAnzeige.value!.getippt);
  antworten(punktBei([99, 99, 10])); // Klick irgendwo: der getippte Wert gilt
  await lauf;
  assert.deepEqual(lageM(zq), matMal(verschiebung([12.5, 0, 0]), m0));
  // Zahlenmodus: keine Punkte, ein Feld
  const m1 = lageM(zq);
  const lauf2 = ziehenStarten({ ids: [zq], basis: [0, 0, 0], griff: "z", zahl: true });
  const f2 = frage();
  assert.equal(f2.punkt, false);
  assert.deepEqual(f2.felder.map((x) => x.name), ["Z"]);
  antworten(tippen(10));
  await lauf2;
  assert.deepEqual(lageM(zq), matMal(verschiebung([0, 0, 10]), m1));
  assert.deepEqual(zustand.value.auswahl.objekte, [zq]);
});

await test(`[${kernArt}] Kopie (c): Original bleibt, Kopie am Ziel und gewählt, Vorschau über die Liste – ein Schritt`, async () => {
  const m0 = lageM(zq), n = objekte().length;
  const lauf = ziehenStarten({ ids: [zq], basis: [20, 10, 10] });
  antworten({ art: "wahl", wert: "kopie" });
  const f = await warteAuf(() => anforderung.value?.wahl?.find((w) => w.wert === "kopie")?.an && anforderung.value, "Kopie an");
  f.beiBewegung!({ p: [20, -10, 10], roh: [20, -10, 10] });
  assert.equal(H.vorschauBewegung.value, null, "das Original bleibt stehen");
  assert.deepEqual(H.vorschauListe.value, [{ handle: handle(zq), matrix: matMal(verschiebung([0, -20, 0]), m0), stil: "kopie" }]);
  antworten(punktBei([20, -10, 10]));
  await lauf;
  assert.equal(objekte().length, n + 1);
  assert.deepEqual(lageM(zq), m0);
  const kopie = zustand.value.auswahl.objekte[0];
  assert.notEqual(kopie, zq);
  assert.deepEqual(lageM(kopie), matMal(verschiebung([0, -20, 0]), m0));
  assert.equal(schrittName.value.zurueck, "Kopie 0 / -20 / 0");
  assert.ok(vorschauFrei());
  rueckgaengig();
  assert.equal(objekte().length, n);
});

await test(`[${kernArt}] Umschalt+D + Bewegen = ein Rückgängig-Schritt; Esc → die Kopie bleibt deckungsgleich`, async () => {
  waehlen([zq]);
  H.mausPunkt.value = null;
  const m0 = lageM(zq), n = objekte().length;
  const lauf = starten("bearbeiten.duplizieren");
  const f = await warteAuf(() => anforderung.value?.zugEbene && anforderung.value, "Folgefrage nach dem Duplizieren");
  assert.equal(objekte().length, n + 1);
  assert.match(f.hinweis, /Duplikat verschieben/);
  antworten(tippen(10, 0, 0));
  await lauf;
  const kopie = zustand.value.auswahl.objekte[0];
  assert.notEqual(kopie, zq);
  assert.deepEqual(lageM(kopie), matMal(verschiebung([10, 0, 0]), m0));
  assert.equal(schrittName.value.zurueck, "Duplizieren und verschieben 10 / 0 / 0");
  rueckgaengig();
  assert.equal(objekte().length, n, "ein Schritt: Kopie und Verschieben zusammen zurück");
  assert.deepEqual(lageM(zq), m0);
  // Esc während des Folgens: Kopie bleibt deckungsgleich, Schritt „Duplizieren“
  waehlen([zq]);
  const lauf2 = starten("bearbeiten.duplizieren");
  await warteAuf(() => anforderung.value?.zugEbene, "Folgefrage");
  abbrechen("nutzer");
  await lauf2;
  assert.equal(objekte().length, n + 1);
  const k2 = objekte().find((o) => o.id !== zq && !objekte().slice(0, n).some((x) => x.id === o.id))!;
  assert.deepEqual(lageM(k2.id), m0);
  assert.equal(schrittName.value.zurueck, "Duplizieren");
  rueckgaengig();
  // Fern: Duplizieren ohne Fragen wie bisher
  const r = await starten("bearbeiten.duplizieren", { quelle: "fern" });
  assert.equal(r.status, "fertig");
  assert.equal(objekte().length, n + 1);
  rueckgaengig();
});

await test(`[${kernArt}] G ohne Maus: „x“, 15 → Δ (15,0,0) – für die Oberfläche wie für Fern; G folgt der Maus, Klick setzt; b = Basispunkt (Punkt zu Punkt)`, async () => {
  waehlen([zq]);
  H.mausPunkt.value = null;
  const m0 = lageM(zq);
  await bedienen("transform.verschieben", { art: "achse", achse: "x" }, tippen(15));
  assert.deepEqual(lageM(zq), matMal(verschiebung([15, 0, 0]), m0));
  const m1 = lageM(zq);
  // Fern: der bisherige Ablauf (Basispunkt → Zielpunkt, keine Zugebene)
  const fern = starten("transform.verschieben", { quelle: "fern" });
  const ff = await warteAuf(() => anforderung.value, "Fern-Frage");
  assert.equal(ff.zugEbene, undefined);
  antworten({ art: "achse", achse: "x" });
  await warteAuf(() => anforderung.value !== ff && anforderung.value, "Achse");
  antworten(tippen(15));
  await fern;
  assert.deepEqual(lageM(zq), matMal(verschiebung([15, 0, 0]), m1));
  // G folgt der Maus: Basis = Mausstelle, Vorschau ohne Kern, Klick übernimmt
  const m2 = lageM(zq);
  H.mausPunkt.value = [40, 10, 10];
  const lauf = starten("transform.verschieben");
  const f = await warteAuf(() => anforderung.value?.zugEbene && anforderung.value, "G-Frage");
  assert.equal(f.zug, false);
  assert.deepEqual(f.zugEbene!.ursprung, [40, 10, 10]);
  const n0 = anfragen.length;
  f.beiBewegung!({ p: [52.4, 10, 10], roh: [52.4, 10, 10] });
  assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([12, 0, 0]));
  assert.equal(anfragen.length, n0);
  antworten(punktBei([52.4, 10, 10]));
  await lauf;
  assert.deepEqual(lageM(zq), matMal(verschiebung([12, 0, 0]), m2));
  assert.equal(schrittName.value.zurueck, "Verschieben 12 / 0 / 0");
  // b: Basispunkt wählen, dann Zielpunkt – Δ exakt (Fang statt Raster)
  const m3 = lageM(zq);
  const lauf2 = starten("transform.verschieben");
  await warteAuf(() => anforderung.value?.zugEbene, "G-Frage");
  antworten({ art: "wahl", wert: "basis" });
  await warteAuf(() => anforderung.value?.hinweis.includes("Basispunkt"), "Basispunkt-Frage");
  antworten({ art: "punkt", punkt: { p: [1.25, 2, 0] } });
  const ziel = await warteAuf(() => anforderung.value?.hinweis.includes("Zielpunkt") && anforderung.value, "Zielpunkt-Frage");
  assert.equal(ziel.zugEbene, undefined, "Zielpunkt mit Fang, nicht auf der Zugebene");
  ziel.beiBewegung!({ p: [4.5, 9, 3] });
  assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([3.25, 7, 3]));
  antworten({ art: "punkt", punkt: { p: [4.5, 9, 3] } });
  await lauf2;
  assert.deepEqual(lageM(zq), matMal(verschiebung([3.25, 7, 3]), m3));
});

await test(`[${kernArt}] Zug-Automat, Kurven: zwei schnelle Züge (der zweite vor dem Einbacken des ersten) kommen beide an; die Anzeige hält die wartende Lage am alten Handle; Rückgängig verwirft`, async () => {
  await bedienen("datei.neu");
  const kurve = await freiesRechteck();
  const min0 = await kurvenMin(kurve);
  const h0 = handle(kurve);
  const z1 = Z.bewegungUebernehmen([kurve], [10, 0, 0], [kurve]);
  assert.deepEqual(H.ausstehendeLagen.value.get(kurve), { handle: h0, matrix: verschiebung([10, 0, 0]) }, "Anzeige am Ziel, solange eingebacken wird");
  const z2 = Z.bewegungUebernehmen([kurve], [0, 5, 0], [kurve]);
  assert.deepEqual(H.ausstehendeLagen.value.get(kurve)!.matrix, verschiebung([10, 5, 0]), "der zweite baut auf dem ersten auf");
  assert.deepEqual(await Promise.all([z1, z2]), [true, true]);
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 10, min0[1] + 5, min0[2]]));
  assert.equal(H.ausstehendeLagen.value.size, 0);
  assert.deepEqual(zustand.value.auswahl.objekte, [kurve]);
  rueckgaengig();
  assert.ok(nahe3(await kurvenMin(kurve), [min0[0] + 10, min0[1], min0[2]]), "je Zug ein Schritt");
  wiederholen();
  // Rückgängig während des Einbackens: beide wartenden verfallen, Anzeige zurück
  const vorher = zustand.value;
  const z3 = Z.bewegungUebernehmen([kurve], [5, 0, 0], [kurve]);
  const z4 = Z.bewegungUebernehmen([kurve], [0, 5, 0], [kurve]);
  meldung.value = null;
  assert.equal(rueckgaengig(), true);
  assert.deepEqual(await Promise.all([z3, z4]), [false, false]);
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /verworfen/);
  assert.equal(H.ausstehendeLagen.value.size, 0);
  assert.equal(wiederholen(), true);
  assert.equal(zustand.value.szene, vorher.szene);
});

await test(`[${kernArt}] Vorschau-Liste: 3 Vorschaukörper mit Matrizen und Stil, 2 Originale ausgeblendet; nach Esc Liste leer und alle Handles frei`, async () => {
  const { ansichtBinden2 } = await import("../src/app/ansicht/bindung2.ts");
  const gezeichnet = new Set<string>();
  const liste: { matrix: Matrix4 | null; stil: string; dreiecke: number }[][] = [];
  const aus: string[][] = [];
  const teile: Record<string | symbol, unknown> = {
    koerperSetzen: (id: string) => gezeichnet.add(id),
    linienSetzen: (id: string) => gezeichnet.add(id),
    entfernen: (id: string) => gezeichnet.delete(id),
    ids: () => [...gezeichnet],
    koerperAnzahl: () => gezeichnet.size,
    vorschauListeSetzen: (l: { netz: { indizes: Uint32Array }; matrix: Matrix4 | null; stil: string }[]) => liste.push(l.map((e) => ({ matrix: e.matrix, stil: e.stil, dreiecke: e.netz.indizes.length / 3 }))),
    ausblendenListe: (ids: string[]) => aus.push([...ids]),
  };
  const ansicht = new Proxy(teile, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
  const los = ansichtBinden2(ansicht as unknown as Parameters<typeof ansichtBinden2>[0]);
  try {
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), tippen(10, 10), tippen(10));
    await bedienen("koerper.quader", klick([30, 0, 0]), tippen(10, 10), tippen(10));
    const [a, b] = objekte();
    const h0 = await handlesNachAufraeumen();
    if (!befehl("test.vorschauliste"))
      befehlAnmelden({
        id: "test.vorschauliste",
        name: "Vorschau-Liste (Test)",
        suchbegriffe: [],
        gruppe: "transform", typ: "werkzeug", kategorie: "bearbeiten",
        symbol: "·",
        beschreibung: "Test",
        ausfuehren: async (kx) => {
          kx.amEnde(() => batch(() => ((H.vorschauListe.value = []), (H.vorschauErsetztListe.value = []))));
          const hs: number[] = [];
          for (let i = 0; i < 3; i++) {
            const { koerper } = await kx.kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [5, 5, 5 + i] } }, { signal: kx.signal });
            kx.belegen(koerper);
            hs.push(koerper);
          }
          batch(() => {
            H.vorschauListe.value = hs.map((h, i) => ({ handle: h, matrix: verschiebung([i * 10, 0, 20]), ...(i === 1 && { stil: "ziel" as const }) }));
            H.vorschauErsetztListe.value = [a.id, b.id];
          });
          await kx.frage({ hinweis: "Vorschau-Liste", punkt: false, felder: [], fertigErlaubt: true });
        },
      });
    const lauf = starten("test.vorschauliste");
    await warteAuf(() => liste.at(-1)?.length === 3, "3 Vorschaukörper gezeichnet");
    const zuletzt = liste.at(-1)!;
    assert.deepEqual(zuletzt.map((e) => e.matrix), [0, 1, 2].map((i) => verschiebung([i * 10, 0, 20])));
    assert.deepEqual(zuletzt.map((e) => e.stil), ["vorschau", "ziel", "vorschau"]);
    assert.ok(zuletzt.every((e) => e.dreiecke === 12), "je ein Quader-Netz");
    assert.deepEqual(aus.at(-1), [a.id, b.id]);
    assert.equal(belegteHandles().length, 3);
    // Esc
    abbrechen("nutzer");
    assert.equal((await lauf).status, "abgebrochen");
    assert.deepEqual(liste.at(-1), []);
    assert.deepEqual(aus.at(-1), []);
    assert.equal(belegteHandles().length, 0);
    assert.equal(await handlesNachAufraeumen(), h0, "alle Vorschau-Handles frei");
  } finally {
    los();
  }
});

// Bindung mit einer Ansicht-Attrappe (Node ohne WebGL): merkt Gezeichnetes, alle anderen Aufrufe schluckt sie; die
// Haken der Bindung (onZugStart, onZugEnde, onKontext …) landen in `teile` und lassen sich direkt aufrufen
async function mitAttrappe(f: (teile: Record<string | symbol, unknown>) => Promise<void>) {
  const { ansichtBinden2 } = await import("../src/app/ansicht/bindung2.ts");
  const gezeichnet = new Set<string>();
  const teile: Record<string | symbol, unknown> = {
    koerperSetzen: (id: string) => gezeichnet.add(id),
    linienSetzen: (id: string) => gezeichnet.add(id),
    entfernen: (id: string) => gezeichnet.delete(id),
    ids: () => [...gezeichnet],
    koerperAnzahl: () => gezeichnet.size,
  };
  const ansicht = new Proxy(teile, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
  const los = ansichtBinden2(ansicht as unknown as Parameters<typeof ansichtBinden2>[0]);
  try {
    await f(teile);
  } finally {
    los();
  }
}
type Haken = (...a: unknown[]) => unknown;
const treffer = (objekt: string | undefined, p: Vec3, roh?: Vec3) => ({ art: objekt ? "koerper" : "leer", ...(objekt && { objekt }), p, ...(roh && { roh }), strahl: { ursprung: [0, 0, 100] as Vec3, richtung: [0, 0, -1] as Vec3 }, bildschirm: { x: 0, y: 0 }, mod: { umschalt: false, strg: false, alt: false } });

await test(`[${kernArt}] Loslassen ohne Messwert (Blick entlang der gesperrten Achse) übernimmt den zuletzt gezeigten Wert – nicht den Platzhalter (0,0,0)`, async () => {
  await mitAttrappe(async (teile) => {
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), tippen(20, 20), tippen(10));
    const [o] = objekte();
    const m0 = lageM(o.id);
    assert.equal((teile.onZugStart as Haken)({ art: "koerper", treffer: treffer(o.id, [10, 10, 10]), mod: { umschalt: false, strg: false, alt: false } }), "zug");
    antworten({ art: "achse", achse: "z" });
    const f = await warteAuf(() => anforderung.value?.achse && anforderung.value, "Z gesperrt");
    f.beiBewegung!({ p: [10, 10, 10], roh: [10, 10, 10] }); // neue Achse: die stehende Maus verankert (ohne Sprung)
    f.beiBewegung!({ p: [10, 10, 13.2], roh: [10, 10, 13.2] });
    assert.deepEqual(H.vorschauBewegung.value!.matrix, verschiebung([0, 0, 3]));
    (teile.onZugEnde as Haken)(treffer(undefined, [0, 0, 0]), { umschalt: false, strg: false }); // kein roh
    await warteAuf(() => !aktiv.value, "Zug fertig");
    assert.deepEqual(lageM(o.id), matMal(verschiebung([0, 0, 3]), m0), "zuletzt gezeigter Wert, nicht −10 zum Nullpunkt");
  });
});

await test(`[${kernArt}] Rechtsklick bricht „G folgt der Maus“ und Umschalt+D ab (wie Esc), nichts übernommen bzw. Kopie deckungsgleich`, async () => {
  await mitAttrappe(async (teile) => {
    const [o] = objekte();
    waehlen([o.id]);
    H.mausPunkt.value = [10, 10, 10];
    const vorher = zustand.value;
    const lauf = starten("transform.verschieben");
    const f = await warteAuf(() => anforderung.value?.zugEbene && anforderung.value, "G-Frage");
    f.beiBewegung!({ p: [25, 10, 10], roh: [25, 10, 10] });
    (teile.onKontext as Haken)(treffer(o.id, [25, 10, 10]), 5, 5);
    assert.equal((await lauf).status, "abgebrochen");
    assert.equal(zustand.value, vorher);
    assert.ok(vorschauFrei());
    const n = objekte().length;
    const lauf2 = starten("bearbeiten.duplizieren");
    await warteAuf(() => anforderung.value?.zugEbene, "Folgefrage");
    (teile.onKontext as Haken)(treffer(undefined, [0, 0, 0]), 5, 5);
    await lauf2;
    assert.equal(objekte().length, n + 1);
    assert.equal(schrittName.value.zurueck, "Duplizieren");
    rueckgaengig();
    // Ohne Bewegung (kein Befehl) wählt der Rechtsklick wie bisher das Objekt darunter
    waehlen([]);
    (teile.onKontext as Haken)(treffer(o.id, [10, 10, 10]), 5, 5);
    assert.deepEqual(zustand.value.auswahl.objekte, [o.id]);
  });
});

console.log(`\nAlle ${n} Greifen-Tests bestanden (${kernArg ? `Kern: ${kernArt}` : "Mathe, Gizmo, Kern: wasm"}).`);

if (!kernArg) {
  // fwkern in einem eigenen Prozess (eigener Worker, eigener Zustand)
  const addon = fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  if (process.env.FORMWERK_OHNE_NATIV === "1") console.log("⚠ FORMWERK_OHNE_NATIV=1 – nativer Durchlauf übersprungen");
  else if (!existsSync(process.env.FW_ADDON_PATH ?? addon)) console.log("⚠ fwkern nicht gebaut (npm run build:kern) – nativer Durchlauf übersprungen");
  else {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--kern=nativ"], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
process.exit(0);
