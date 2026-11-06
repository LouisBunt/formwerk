// Referenzbild (F0-2): ein Bild maßstäblich als halbtransparente Fläche auf einer Ebene (XY auf dem Bett, XZ vorne,
// YZ rechts) – zum Nachzeichnen. Eine Überlagerung der Ansicht, KEIN Szene-Objekt: kein Verlaufsschritt, nicht im
// Projekt gespeichert, nicht druckbar. Weg mit referenzbilderEntfernen() (datei.neu, Befehl „Referenzbilder entfernen“).
// Die Ansicht muss Zusatzobjekte annehmen (Ansicht2.zusatzSetzen – Patch-Zeile im Ergebnis F0-2); sonst bleibt nur
// die Liste (Tests ohne Fenster).

import { signal } from "@preact/signals";
import { aktiveAnsicht2 } from "../app/ansicht/bindung2.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { EBENEN, type EbenenWahl } from "./kurven.ts";

export interface Referenzbild {
  id: string;
  name: string;
  breite: number; // mm
  hoehe: number; // mm
  ebene: EbenenWahl;
  mitte: Vec3; // Weltlage der Bildmitte
}

export const referenzbilder = signal<readonly Referenzbild[]>([]);

type ZusatzAnsicht = { zusatzSetzen?: (o: unknown, an: boolean) => void };
const anzeigen = new Map<string, { objekt: unknown; ansicht: ZusatzAnsicht; weg: () => void }>();
let nr = 0;

export const referenzAnzeigeMoeglich = () => typeof (aktiveAnsicht2() as unknown as ZusatzAnsicht | null)?.zusatzSetzen === "function";

// Lage: Mitte in Weltkoordinaten (u, v in der Ebene → Welt)
export function ebenenPunkt(wahl: EbenenWahl, u: number, v: number): Vec3 {
  const e = EBENEN[wahl].ebene;
  const n = e.normale, x = e.xRichtung;
  const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  return [x[0] * u + y[0] * v, x[1] * u + y[1] * v, x[2] * u + y[2] * v];
}

export async function referenzbildAnlegen(name: string, daten: Uint8Array, o: { breite: number; hoehe: number; ebene: EbenenWahl; mitte: Vec3 }): Promise<Referenzbild> {
  const r: Referenzbild = { id: `ref${++nr}`, name, breite: o.breite, hoehe: o.hoehe, ebene: o.ebene, mitte: o.mitte };
  const a = aktiveAnsicht2() as unknown as ZusatzAnsicht | null;
  if (a?.zusatzSetzen && typeof createImageBitmap === "function") {
    const THREE = await import("three");
    const bitmap = await createImageBitmap(new Blob([daten as BlobPart]), { imageOrientation: "flipY" });
    const textur = new THREE.Texture(bitmap as unknown as HTMLImageElement);
    textur.colorSpace = THREE.SRGBColorSpace;
    textur.needsUpdate = true;
    const geo = new THREE.PlaneGeometry(o.breite, o.hoehe);
    const mat = new THREE.MeshBasicMaterial({ map: textur, transparent: true, opacity: 0.65, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(geo, mat);
    // PlaneGeometry liegt in XY mit Normale +Z; XZ: um X kippen (Bild-oben → +Z, Normale → −Y), YZ: dazu um Z drehen
    if (o.ebene === "xz") mesh.rotation.set(Math.PI / 2, 0, 0);
    if (o.ebene === "yz") mesh.rotation.set(Math.PI / 2, 0, Math.PI / 2, "ZXY");
    // Auf dem Bett knapp darüber (sonst flimmert es mit dem Raster)
    mesh.position.set(o.mitte[0], o.mitte[1], o.mitte[2] + (o.ebene === "xy" ? 0.05 : 0));
    mesh.renderOrder = -1;
    mesh.userData.referenzbild = r.id;
    mesh.raycast = () => {}; // nicht anklickbar
    a.zusatzSetzen(mesh, true);
    anzeigen.set(r.id, {
      objekt: mesh,
      ansicht: a,
      weg: () => {
        geo.dispose();
        mat.dispose();
        textur.dispose();
        bitmap.close();
      },
    });
  }
  referenzbilder.value = [...referenzbilder.peek(), r];
  return r;
}

export function referenzbilderEntfernen(ids?: readonly string[]): number {
  const weg = referenzbilder.peek().filter((r) => !ids || ids.includes(r.id));
  for (const r of weg) {
    const x = anzeigen.get(r.id);
    if (x) {
      try {
        x.ansicht.zusatzSetzen?.(x.objekt, false);
      } finally {
        x.weg();
      }
      anzeigen.delete(r.id);
    }
  }
  referenzbilder.value = referenzbilder.peek().filter((r) => !weg.includes(r));
  return weg.length;
}
