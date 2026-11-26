// Reine three.js-Mathe: echte Ansicht2-Methoden ohne Renderer, DOM oder CAD-Kern.
// Seit 0.8.6 (druckerfrei) gibt es kein Bett mehr: „Alles zeigen“ richtet sich nur nach den sichtbaren Objekten, eine
// leere Szene zeigt 20 × 20 cm um den Ursprung (LEERE_SZENE = 100 mm je Richtung).
// Aufruf: node scripts/rahmung-test.ts
import assert from "node:assert/strict";
import * as THREE from "three";
import { Ansicht2, type Einpassen, LEERE_SZENE } from "../src/app/ansicht/ansicht2.ts";

interface MatheAnsicht {
  objektGruppe: THREE.Group;
  objekte: Map<string, { gruppe: THREE.Group }>;
  blick(richtung: THREE.Vector3, aspect: number, fov: number, einpassen: Einpassen): { position: THREE.Vector3; ziel: THREE.Vector3 };
}
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const iso = v(1, -1.3, 1);
const ansicht = () => {
  const a = Object.create(Ansicht2.prototype) as MatheAnsicht;
  a.objektGruppe = new THREE.Group();
  a.objekte = new Map();
  return a;
};
function wuerfel(a: MatheAnsicht, id: string, x = 0, y = 0, z = 5, sichtbar = true) {
  const gruppe = new THREE.Group();
  gruppe.add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10)));
  gruppe.position.set(x, y, z);
  gruppe.visible = sichtbar;
  a.objektGruppe.add(gruppe);
  a.objekte.set(id, { gruppe });
}
function imBild(a: MatheAnsicht, ids: Einpassen, aspect: number, punkte: THREE.Vector3[], richtung = iso) {
  const { position, ziel } = a.blick(richtung, aspect, 35, ids);
  const kamera = new THREE.PerspectiveCamera(35, aspect, 0.1, 20000);
  kamera.up.set(0, 0, 1);
  kamera.position.copy(position);
  kamera.lookAt(ziel);
  kamera.updateMatrixWorld();
  for (const p of punkte) {
    const q = p.clone().project(kamera);
    assert.ok(Math.abs(q.x) < 1 && Math.abs(q.y) < 1 && Math.abs(q.z) < 1,
      `Punkt ${p.toArray()} außerhalb des Bildes: ${q.toArray()}`);
  }
  return { position, ziel };
}
const leerEcken = [v(-LEERE_SZENE, -LEERE_SZENE, 0), v(LEERE_SZENE, -LEERE_SZENE, 0), v(-LEERE_SZENE, LEERE_SZENE, 0), v(LEERE_SZENE, LEERE_SZENE, 0)];
let n = 0;
function test(name: string, f: () => void) { f(); console.log(`✓ ${name}`); n++; }

test("Import: 10-mm-Würfel – Alles und Auswahl zeigen den Würfel (ohne Bett), Alles mit breiterem Rand", () => {
  const a = ansicht();
  wuerfel(a, "import", 80, 60);
  for (const aspect of [16 / 9, 1, 9 / 16]) {
    const alles = imBild(a, true, aspect, [v(75, 55, 0), v(85, 65, 10)]);
    const auswahl = a.blick(iso, aspect, 35, ["import"]);
    assert.deepEqual(alles.ziel.toArray(), [80, 60, 5]);
    assert.deepEqual(auswahl.ziel.toArray(), [80, 60, 5]);
    assert.ok(Math.abs(alles.position.distanceTo(alles.ziel) / auswahl.position.distanceTo(auswahl.ziel) - 1.4 / 1.1) < 1e-9);
  }
});

test("Rand: Abstand = Hüllkugel / sin(halber begrenzender FOV) × 1,1 (Auswahl) bzw. × 1,4 (Alles)", () => {
  const a = ansicht();
  wuerfel(a, "a", 1000);
  for (const aspect of [2, 0.5]) {
    const b = a.blick(iso, aspect, 35, ["a"]);
    const halb = Math.min(35 * Math.PI / 360, Math.atan(Math.tan(35 * Math.PI / 360) * aspect));
    const soll = Math.sqrt(75) / Math.sin(halb);
    assert.ok(Math.abs(b.position.distanceTo(b.ziel) - soll * 1.1) < 1e-9);
    const c = a.blick(iso, aspect, 35, true); // nur der breitere Rand
    assert.ok(Math.abs(c.position.distanceTo(c.ziel) - soll * 1.4) < 1e-9);
  }
});

test("Leere Szene und leere Auswahl zeigen 20 × 20 cm um den Ursprung, auch im Hochformat", () => {
  assert.equal(LEERE_SZENE, 100);
  for (const ids of [true, []] as const) {
    const b = imBild(ansicht(), ids, 0.5, leerEcken);
    assert.deepEqual(b.ziel.toArray(), [0, 0, 0]);
  }
});

test("Fernes und schwebendes Objekt: Alles und Auswahl haben dieselbe Mitte (kein Bett mehr)", () => {
  for (const [x, z] of [[1000, 5], [0, 50]]) {
    const a = ansicht();
    wuerfel(a, "a", x, 0, z);
    const alles = a.blick(iso, 1, 35, true), auswahl = a.blick(iso, 1, 35, ["a"]);
    assert.deepEqual(alles.ziel, auswahl.ziel); // gleiche Mitte – kein Bett dazugenommen
    assert.ok(Math.abs(alles.position.distanceTo(alles.ziel) / auswahl.position.distanceTo(auswahl.ziel) - 1.4 / 1.1) < 1e-9);
  }
});

test("Verdeckte Objekte zählen nicht mit, die Lücke zwischen zwei fernen Objekten schon (Hülle)", () => {
  const a = ansicht();
  wuerfel(a, "links", -1000);
  wuerfel(a, "rechts", 1000);
  wuerfel(a, "versteckt", 0, 0, 5, false);
  const alles = a.blick(iso, 1, 35, true), auswahl = a.blick(iso, 1, 35, ["links", "rechts"]);
  assert.deepEqual(alles.ziel, auswahl.ziel); // gleiche Hülle – Verstecktes nicht dazugenommen
  assert.ok(Math.abs(alles.position.distanceTo(alles.ziel) / auswahl.position.distanceTo(auswahl.ziel) - 1.4 / 1.1) < 1e-9);
});

test("Alles zeigt jedes sichtbare Objekt ganz, in jeder Blickrichtung und im Hochformat", () => {
  const a = ansicht();
  wuerfel(a, "rand", 128, 0, 5.05);
  wuerfel(a, "gross", -200, 0, 5);
  for (const richtung of [iso, v(0, -1, 0), v(0, -0.0001, 1)])
    imBild(a, true, 0.5, [v(133, 5, 10.05), v(123, -5, 0.05), v(-205, -5, 0), v(-195, 5, 10)], richtung);
});

console.log(`\nAlle ${n} Rahmungs-Tests bestanden.`);
