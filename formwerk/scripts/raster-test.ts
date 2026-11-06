// Raster und Lineal (F13 A1), rein: Stufenwahl und stetige Überblendung des Bodenrasters (app/ansicht/raster.ts),
// Lineal-Marken in Ortho und Perspektive (app/ansicht/lineal.ts), Bezugsebene, Ortho-Frustum, H/Alt+H
// (app/sichtbarkeit.ts). Sollwerte analytisch: Ortho von oben mit 4 px/mm → x = 400 + 4·X; Frustumhöhe 2·d·tan(fov/2).
//   node scripts/raster-test.ts
import assert from "node:assert/strict";
import * as THREE from "three";
import { allesEinblenden, auswahlAusblenden, ERST_AUSWAEHLEN } from "../src/app/sichtbarkeit.ts";
import { bezugsebene, cmText, ebenenTreffer, kantig, linealStand, orthoHoehe, perspektivAbstand, type Projektion, teilSchritt, zahlSchritt } from "../src/app/ansicht/lineal.ts";
import { linienStaerke, RASTER_WEITE, rasterStufe, rasterText, sichtTiefe, staerke } from "../src/app/ansicht/raster.ts";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  f();
  n++;
  console.log(`✓ ${name}`);
};
const nahe = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b} (± ${tol})`);

test("Stufenwahl: 10 px/cm → 1 cm, 6 px/cm → 10 cm, 0,6 px/cm → 1 m; Text für die Statusleiste", () => {
  assert.equal(rasterStufe(1).schritt, 10); // 10 px je cm
  assert.equal(rasterStufe(0.6).schritt, 100); // 6 px je cm < 8 → 10 cm (60 px)
  assert.equal(rasterStufe(0.06).schritt, 1000); // 0,6 px je cm → 1 m (60 px)
  assert.equal(rasterStufe(0.8).schritt, 10); // genau 8 px: bleibt
  assert.equal(rasterStufe(25).schritt, 10); // nah dran: nie feiner als 1 cm
  assert.deepEqual([rasterText(10), rasterText(100), rasterText(1000), rasterText(10000)], ["1 cm", "10 cm", "1 m", "10 m"]);
  // Stärke einer Schar: 0 bei 8 px, ½ bei 80 px, 1 ab 800 px
  nahe(staerke(8), 0);
  nahe(staerke(80), 0.5);
  nahe(staerke(800), 1);
  nahe(staerke(8000), 1);
});

test("Überblendung stetig: jede Linienschar (1 cm, 10 cm, 1 m) ändert sich beim Zoomen ohne Sprung – auch beim Stufenwechsel", () => {
  for (const abstand of [10, 100, 1000]) {
    let vorher = linienStaerke(5, abstand);
    for (let px = 5; px > 0.001; px /= 1.002) {
      const s = linienStaerke(px, abstand);
      assert.ok(Math.abs(s - vorher) < 0.002, `Sprung bei ${px.toFixed(4)} px/mm, Schar ${abstand} mm: ${vorher} → ${s}`);
      vorher = s;
    }
  }
  // Am Wechsel 0,8 px/mm: die 1-cm-Schar geht gegen 0, die 10-cm-Schar steht auf ½ (80 px)
  nahe(linienStaerke(0.8 + 1e-9, 10), 0, 1e-6);
  nahe(linienStaerke(0.8 - 1e-9, 10), 0);
  nahe(linienStaerke(0.8 + 1e-9, 100), 0.5, 1e-6);
  nahe(linienStaerke(0.8 - 1e-9, 100), 0.5, 1e-6);
  nahe(rasterStufe(0.8 + 1e-9).mischung, 0, 1e-6);
});

// Ortho von oben: Bild 800 × 600, 4 px/mm, Ziel im Ursprung → x = 400 + 4·X, y = 300 − 4·Y
const orthoOben = (pxJeMm = 4, breite = 800, hoehe = 600): Projektion => ({
  breite,
  hoehe,
  blick: [0, 0, -1],
  ziel: [0, 0, 0],
  strahl: (x, y) => ({ ursprung: [(x - breite / 2) / pxJeMm, (hoehe / 2 - y) / pxJeMm, 1000], richtung: [0, 0, -1] }),
  bild: (p) => ({ x: breite / 2 + p[0] * pxJeMm, y: hoehe / 2 - p[1] * pxJeMm }),
});

test("Lineal Ortho von oben, 4 px/mm, 800 px breit, Ziel 0: Schritt 2 cm, Marke 4 cm bei x = 400 + 160 = 560", () => {
  const l = linealStand(orthoOben())!;
  assert.deepEqual([l.ebene.normale, l.ebene.oben, l.ebene.links, l.ebene.wert], [2, 0, 1, 0]);
  assert.equal(l.oben!.schritt, 20); // 1 cm = 40 px < 56 → 2 cm = 80 px
  const m = l.oben!.marken.find((x) => x.v === 40)!;
  nahe(m.pos, 560, 1e-9);
  assert.equal(m.text, "4");
  assert.equal(l.oben!.teil, 2); // 10 Teilstriche je Schritt: 2 mm = 8 px ≥ 5
  // links: Y nach oben – Marke Y = 40 mm bei y = 300 − 160 = 140
  nahe(l.links!.marken.find((x) => x.v === 40)!.pos, 140, 1e-9);
  // Zahlen alle 2 cm, dazwischen nur Teilstriche
  const zahlen = l.oben!.marken.filter((x) => x.text !== undefined).map((x) => x.v);
  assert.ok(zahlen.every((v) => Math.abs(v / 20 - Math.round(v / 20)) < 1e-9));
  assert.ok(zahlen.includes(-100) && zahlen.includes(100)); // Bildrand ±100 mm
});

test("Zahlenabstand 1/2/5 · 10^k mm mit ≥ 56 px, Teilstriche (≥ 5 px, ≥ 1 mm), Dezimalen bei starkem Zoom", () => {
  assert.equal(zahlSchritt(4), 20);
  assert.equal(zahlSchritt(1), 100); // 1 px/mm: 5 cm = 50 px < 56 → 10 cm
  assert.equal(zahlSchritt(0.1), 1000);
  assert.equal(zahlSchritt(11.2), 5); // 5 mm = 56 px
  assert.equal(zahlSchritt(60), 1); // > 50 px/mm
  assert.equal(teilSchritt(20, 4), 2);
  assert.equal(teilSchritt(100, 1), 10);
  assert.equal(teilSchritt(2, 50), 1); // > 50 px/mm: Teilstriche 1 mm
  assert.equal(teilSchritt(1, 60), 0); // unter 1 mm nicht
  assert.equal(cmText(25, 5), "2,5");
  assert.equal(cmText(-30, 10), "−3");
  assert.equal(cmText(0, 10), "0");
  assert.equal(cmText(100, 20), "10");
});

// Perspektive mit three.js: Projektion wie die Ansicht (Bildkoordinaten relativ zur Leinwand)
function perspektive(position: Vec3, ziel: Vec3, breite = 900, hoehe = 600, fov = 35): Projektion {
  const k = new THREE.PerspectiveCamera(fov, breite / hoehe, 0.1, 20000);
  k.up.set(0, 0, 1);
  k.position.set(...position);
  k.lookAt(...ziel);
  k.updateMatrixWorld();
  k.updateProjectionMatrix();
  const ray = new THREE.Raycaster();
  const v = new THREE.Vector3();
  const b = k.getWorldDirection(new THREE.Vector3());
  return {
    breite,
    hoehe,
    ziel,
    blick: [b.x, b.y, b.z],
    strahl: (x, y) => {
      ray.setFromCamera(new THREE.Vector2((x / breite) * 2 - 1, -(y / hoehe) * 2 + 1), k);
      return { ursprung: [ray.ray.origin.x, ray.ray.origin.y, ray.ray.origin.z], richtung: [ray.ray.direction.x, ray.ray.direction.y, ray.ray.direction.z] };
    },
    bild: (p) => {
      v.set(...p).project(k);
      return v.z > 1 || v.z < -1 ? null : { x: ((v.x + 1) / 2) * breite, y: ((1 - v.y) / 2) * hoehe };
    },
  };
}

test("Perspektive iso (auch Formwerks Iso [1, −1,3, 1] gilt als Gleichstand → XY): jede Marke, zurückprojiziert, trifft die Bezugsebene bei Achse = v (≤ 1e-6)", () => {
  for (const [pos, ziel] of [
    [[260, -340, 260], [0, 0, 0]],
    [[120, -80, 300], [30, 10, 0]],
    [[-200, 260, 220], [0, 0, 20]],
  ] as [Vec3, Vec3][]) {
    const p = perspektive(pos, ziel);
    const l = linealStand(p)!;
    assert.equal(l.ebene.normale, 2, "Blick von schräg oben → XY (Boden)");
    let geprueft = 0;
    for (const [seite, s] of [["oben", l.oben], ["links", l.links]] as const) {
      assert.ok(s && s.marken.length > 3, `${seite}: Marken fehlen`);
      // Zeile bzw. Spalte des Lineals: dort, wo die Marken liegen (oben Zeile 0, links Spalte 0 – oder hinter dem Horizont)
      const lage = (m: { pos: number }) => {
        for (let q = 0; q <= (seite === "oben" ? p.hoehe : p.breite); q += 0.25) {
          const r = seite === "oben" ? p.strahl(m.pos, q) : p.strahl(q, m.pos);
          const t = ebenenTreffer(r, l.ebene);
          if (t) return { q, t };
        }
        return null;
      };
      for (const m of s!.marken) {
        const z = lage(m);
        assert.ok(z, "Marke ohne Treffer");
        if (z.q > 0) continue; // nur Marken auf Zeile/Spalte 0 hier exakt prüfen
        nahe(z.t[s!.achse], m.v, 1e-6);
        geprueft++;
      }
    }
    assert.ok(geprueft > 6, `zu wenige Marken geprüft (${geprueft})`);
  }
});

test("Perspektive: fast waagrecht von vorn → XZ durch das Ziel (oben X, links Z); steil von oben → XY, Marken genau", () => {
  const p = perspektive([0, -400, 60], [0, 0, 20]);
  const l = linealStand(p)!;
  assert.equal(l.ebene.normale, 1);
  assert.deepEqual([l.ebene.oben, l.ebene.links, l.ebene.wert], [0, 2, 0]);
  assert.equal(linealStand(perspektive([0, -400, 160], [0, 0, 0]))!.ebene.normale, 1); // |z|/|y| = 0,4 < ¾
  const steil = perspektive([0, -200, 400], [0, 0, 0]);
  const s = linealStand(steil)!;
  assert.equal(s.ebene.normale, 2);
  for (const m of s.oben!.marken) nahe(ebenenTreffer(steil.strahl(m.pos, 0), s.ebene)![0], m.v, 1e-6);
});

test("Liegt die Ebene am oberen Rand nicht im Bild, steht das obere Lineal 30 px unter dem Horizont – und trifft dort genau", () => {
  // Wie Ortho von oben, nur zeigen die Strahlen der oberen 100 Zeilen in den Himmel
  const o = orthoOben();
  const p: Projektion = { ...o, strahl: (x, y) => (y < 100 ? { ursprung: [0, 0, 1000], richtung: [0, 0, 1] } : o.strahl(x, y)) };
  const l = linealStand(p)!;
  for (const m of l.oben!.marken) {
    const t = ebenenTreffer(p.strahl(m.pos, 130), l.ebene)!;
    nahe(t[0], m.v, 1e-6);
  }
  // Ganz ohne Treffer (alles Himmel): kein oberes Lineal
  assert.equal(linealStand({ ...o, strahl: () => ({ ursprung: [0, 0, 1000], richtung: [0, 0, 1] }) })!.oben, null);
});

test("Blick waagrecht von vorn → Bezugsebene XZ (oben X, links Z); kantig (< 3°) → kein Lineal", () => {
  const p = perspektive([0, -300, 0], [0, 0, 0]);
  const e = bezugsebene(p);
  assert.deepEqual([e.normale, e.oben, e.links], [1, 0, 2]);
  const l = linealStand(p)!;
  assert.equal(l.oben!.achse, 0);
  assert.equal(l.links!.achse, 2);
  assert.ok(kantig([1, 0, 0.02], 2)); // 1,1° zur XY-Ebene
  assert.ok(!kantig([1, 0, 0.06], 2)); // 3,4°
  // Iso (Gleichstand): XY
  assert.equal(bezugsebene({ blick: [-1, 1, -1].map((x) => x / Math.sqrt(3)) as Vec3, ziel: [0, 0, 0], bild: (q) => ({ x: q[0] - q[1], y: -q[2] }) }).normale, 2);
});

test("Perspektivische Teilung: überall ≥ 5 px zwischen Strichen und ≥ 56 px zwischen Zahlen", () => {
  for (const position of [[300,-390,300],[100,-130,100],[1500,-1950,1500],[0,-400,60]] as Vec3[]) {
    const l = linealStand(perspektive(position,[0,0,0]))!;
    for (const seite of [l.oben,l.links]) {
      if (!seite) continue;
      const marken = [...seite.marken].sort((a,b) => a.pos-b.pos);
      for (let i=1;i<marken.length;i++) assert.ok(marken[i].pos-marken[i-1].pos >= 5-1e-6, `Striche: ${marken[i].pos-marken[i-1].pos}`);
      const zahlen = marken.filter((m) => m.text !== undefined);
      for (let i=1;i<zahlen.length;i++) assert.ok(zahlen[i].pos-zahlen[i-1].pos >= 56-1e-6, `Zahlen: ${zahlen[i].pos-zahlen[i-1].pos}`);
    }
  }
});

test("Ortho-Frustum: d = 300, fov 35° → Höhe 2 · 300 · tan 17,5° = 189,18 – und zurück", () => {
  nahe(orthoHoehe(300, 35), 2 * 300 * Math.tan((17.5 * Math.PI) / 180), 1e-12);
  nahe(orthoHoehe(300, 35), 189.18, 0.005);
  nahe(perspektivAbstand(orthoHoehe(300, 35), 35), 300, 1e-9);
});

test("H blendet die Auswahl aus (ein Schritt „Ausblenden (2)“, Auswahl weg), ohne Auswahl Meldung; Alt+H alles ein, ohne Verborgenes kein Schritt", () => {
  const k = (id: string, art: "koerper" | "kurve" = "koerper"): SzObjekt =>
    (art === "koerper"
      ? { id, name: id, art, handle: 1, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }
      : { id, name: id, art, handle: 2, platzierung: [...EINS], sichtbar: true, gesperrt: false }) as SzObjekt;
  let s = leereSzene();
  for (const o of [k("a"), k("b"), k("c", "kurve")]) s = mitObjekt(s, o);
  const ohne = auswahlAusblenden({ szene: s, auswahl: { objekte: [], teile: [] } });
  assert.deepEqual(ohne, { meldung: ERST_AUSWAEHLEN });
  const r = auswahlAusblenden({ szene: s, auswahl: { objekte: ["a"], teile: [{ objekt: "c", art: "kante", tag: 3 }] } });
  assert.ok(!("meldung" in r));
  assert.equal(r.name, "Ausblenden (2)");
  assert.deepEqual([...r.zustand.szene.objekte.values()].map((o) => o.sichtbar), [false, true, false]);
  assert.deepEqual(r.zustand.auswahl, { objekte: [], teile: [] });
  const ein = allesEinblenden(r.zustand)!;
  assert.equal(ein.name, "Alles einblenden");
  assert.ok([...ein.zustand.szene.objekte.values()].every((o) => o.sichtbar));
  assert.equal(allesEinblenden(ein.zustand), null);
});

test("Sichttiefe: die Fernebene deckt das ganze Raster (kein schwarzer Vorhang), die Nahebene wächst mit dem Abstand", () => {
  for (const abstand of [50, 300, 2000, 13000, 1e5]) {
    const { nah, fern } = sichtTiefe(abstand);
    // weitester Rasterpunkt: Ecke des Quads, Halbbreite RASTER_WEITE · Abstand, von der Kamera ≤ Abstand + √2 · Halbbreite
    assert.ok(fern >= abstand + Math.SQRT2 * RASTER_WEITE * abstand, `fern ${fern} bei ${abstand}`);
    assert.ok(fern >= 20000);
    assert.ok(nah >= 0.1 && nah <= abstand / 10, `nah ${nah} bei ${abstand}`);
  }
  // nah dran wie bisher: 0,1 mm
  assert.equal(sichtTiefe(100).nah, 0.1);
  assert.equal(sichtTiefe(13000).nah, 13);
  assert.deepEqual(sichtTiefe(NaN), sichtTiefe(1));
});

console.log(`\nAlle ${n} Raster-/Lineal-Tests bestanden.`);
