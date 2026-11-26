// Test-Schnittstelle für die Oberfläche 2.0 (E2E, nur mit FORMWERK_TEST=1).

import { aktiveSkizzeZeile, skizzeAktiv } from "../skizze/modus.ts";
import { aktiv, anforderung } from "../befehle/rahmen.ts";
import { aktiveAnsicht2, zeichnet, zeiger } from "../app/ansicht/bindung2.ts";
import { regionen, regionenRechnen } from "../app/regionen.ts";
import { auswahlModus, kernBereit, offeneAnfragen, zustand } from "../app/zustand.ts";
import { schnitt, schnittBereich, schnittMitBereich } from "../app/ansicht/schnitt.ts";
import { anordnungSetzen } from "../app/ui/anordnung.ts";
import { ANORDNUNGEN, type Anordnung } from "../app/ui/leisten.ts";
import { testSchnittstelleEinrichten } from "./testschnittstelle.ts";

export function testAnmelden2() {
  testSchnittstelleEinrichten({
    kernBeschaeftigt: () => !kernBereit.peek() || offeneAnfragen() > 0 || zeichnet.peek() > 0 || regionenRechnen.peek() || !!aktiveAnsicht2()?.kameraBewegt,
    bildStand: () => aktiveAnsicht2()?.bildStand ?? null,
    welt2bild: (p) => aktiveAnsicht2()?.projizieren(p) ?? null,
    anordnungSetzen: (id) => void (Object.hasOwn(ANORDNUNGEN, id) && anordnungSetzen(id as Anordnung)),
    schnittSetzen: (z) => void (schnitt.value = z === null ? { an: false, z: schnittBereich.peek()?.zMax ?? 0 } : schnittMitBereich({ an: true, z }, schnittBereich.peek())),
    bildPunkt: async (x, y, breite, hoehe) => {
      const r = await aktiveAnsicht2()?.bildAufnehmen({ breite, hoehe, ansicht: "aktuell" });
      if (!r) return null;
      const bild = await createImageBitmap(new Blob([new Uint8Array(r.png)], { type: "image/png" }));
      const c = new OffscreenCanvas(bild.width, bild.height).getContext("2d")!;
      c.drawImage(bild, 0, 0);
      const d = c.getImageData(Math.round(x), Math.round(y), 1, 1).data;
      return [d[0], d[1], d[2]];
    },
    kameraSetzen: async (position, ziel) => void (await aktiveAnsicht2()?.kameraSetzen({ position, ziel })),
    kamera: () => {
      const a = aktiveAnsicht2();
      if (!a) return null;
      const k = a.kameraLesen();
      return { position: k.position, ziel: k.ziel, fov: k.fov, ortho: a.ortho };
    },
    szene: () => {
      const z = zustand.peek();
      return {
        // Ebenen: Lage, Bezug, verwaist; Kurven: ihre Ebene
        objekte: [...z.szene.objekte.values()].map((o) => ({
          id: o.id, art: o.art, name: o.name, handle: "handle" in o ? o.handle : null, platzierung: o.platzierung, sichtbar: o.sichtbar,
          ...((o.art === "ebene" || o.art === "kurve" || o.art === "skizze") && o.ebene && { ebene: o.ebene }),
          ...((o.art === "ebene" || o.art === "skizze") && { bezug: o.bezug ?? null, verwaist: !!o.verwaist }),
          ...(o.art === "skizze" && { modell: o.modell }),
        })),
        skizze: skizzeAktiv.peek(), // offene Skizze (Skizzenmodus)
        skizzenStatus: aktiveSkizzeZeile.peek()?.status ?? null,
        auswahl: z.auswahl,
        regionen: regionen.peek().map((r) => ({ id: r.id, handle: r.handle })),
        befehl: aktiv.peek()?.id ?? null,
        hinweis: anforderung.peek()?.hinweis ?? null,
        // Zeiger der offenen Frage: Punkt nach dem Fang und die Fangart samt Tooltip (Klicks mit Fang-Prüfung)
        zeiger: zeiger.peek() ? { x: zeiger.peek()!.x, y: zeiger.peek()!.y, p: zeiger.peek()!.p, fang: zeiger.peek()!.fang ? { art: zeiger.peek()!.fang!.art, text: zeiger.peek()!.fang!.text } : null } : null,
        felder: anforderung.peek()?.felder.map((f) => ({ name: f.name, wert: f.wert ?? null })) ?? [],
        modus: auswahlModus.peek(),
        darstellung: aktiveAnsicht2()?.ids() ?? [],
        gizmo: aktiveAnsicht2()?.gizmoPunkte() ?? null,
        ansicht: aktiveAnsicht2()?.diagnose() ?? null,
      };
    },
  });
}
