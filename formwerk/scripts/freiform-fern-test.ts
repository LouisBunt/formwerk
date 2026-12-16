// Analytische Fernsteuerungs-Tests für Etappe 6:
// - Alle freiform.*-Befehle über befehl.ausfuehren (parameter)
// - stapel.ausfuehren mit als: "$id"-Aliasen, Verkettung & Rollback bei Fehler
// - MCP-Hilfethema "freiform"
// - Live-Plan-Pinselbahn-Extraktion (planBauen)

import assert from "node:assert/strict";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { skriptAnmelden } from "../src/befehle/skript.ts";
import { formenAnmelden } from "../src/werkzeuge/formen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { kernSetzen, laden, zustand } from "../src/app/zustand.ts";
import { hilfeText } from "../src/fern/hilfe.ts";
import { planBauen } from "../src/fern/live-plan.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { parameterAnmelden } from "../src/fern/parameter.ts";
import { ausfuehren, type FernKontext } from "../src/fern/verteiler.ts";
import { leererZustand } from "../src/szene/szene.ts";
import { pruefen } from "../src/netz/netz.ts";

let bestanden = 0;
async function test(name: string, fn: () => Promise<void>) {
  const t0 = performance.now();
  await fn();
  bestanden++;
  console.log(`✓ ${name} (${Math.round(performance.now() - t0)} ms)`);
}

katalogAnmelden();
grundwerkzeugeAnmelden();
formenAnmelden();
netzBefehleAnmelden();
skriptAnmelden();
parameterAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();

const { setOC } = await import("replicad");
setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
const kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
kernSetzen(kern);
const kx: FernKontext = { methode: "test", client: { id: 1, name: "freiform-fern-test", cwd: null }, signal: new AbortController().signal, zeitlimitMs: 0, fortschritt: () => {} };
const rufen = (methode: string, params: Record<string, unknown> = {}) => ausfuehren(methode, params, kx);

await test("MCP-Hilfethema 'freiform' vorhanden und kompakt (<= 3 KB)", async () => {
    const text = hilfeText("freiform");
    assert.ok(text && text.includes("freiform.grundform") && text.includes("freiform.pinsel") && text.includes("freiform.boolesch"));
    assert.ok(Buffer.byteLength(text, "utf8") <= 3072);
  });

  await test("Live-Plan extrahiert Pinselbahn-Punkte aus freiform.pinsel für sichtbare Live-Animation", async () => {
    const plan = await planBauen({
      befehl: "freiform.pinsel",
      name: "Modellierpinsel",
      parameter: { pinsel: "falte", radius: 8, staerke: 0.7, bahn: [[10, -50, 20], [15, -48, 35], [12, -46, 50]] },
    });
    assert.equal(plan.punkte?.length, 3, "Live-Plan muss alle 3 Pinselbahn-Punkte für die Zeiger-Animation liefern");
  });

  await test("Komplette organische Modellier-Kette im stapel.ausfuehren mit $id-Aliasen (1 Undo-Schritt!)", async () => {
    laden(leererZustand());
    const r = (await rufen("stapel.ausfuehren", {
      name: "Organischer Helm-Test",
      schritte: [
        { befehl: "freiform.grundform", als: "$helm", parameter: { art: "schaedel", subdStufe: 1, symmetrieX: true } },
        { befehl: "freiform.extrudieren", parameter: { ziel: "$helm", richtung: "+z", abstand: 35, skalierung: 0.45 } },
        { befehl: "freiform.schaerfe", parameter: { ziel: "$helm", richtung: "+z", wert: 0.9 } },
        { befehl: "freiform.unterteilen", parameter: { ziel: "$helm", stufe: 2, backen: true } },
        { befehl: "freiform.pinsel", parameter: { ziel: "$helm", pinsel: "abflachen", radius: 20, staerke: 0.8, symmetrieX: true, bahn: [[30, -50, 10], [35, -45, -10]] } },
        { befehl: "freiform.pinsel", parameter: { ziel: "$helm", pinsel: "falte", radius: 8, staerke: 0.7, symmetrieX: true, spline: true, bahn: [[10, -80, 20], [16, -75, 40], [12, -70, 60]] } },
      ],
    })) as { neu: string[] };

    assert.equal(r.neu.length, 1);
    const obj = zustand.peek().szene.objekte.get(r.neu[0]!);
    assert.ok(obj && obj.art === "netz" && obj.freiform);
    const pr = pruefen(obj.netz);
    assert.equal(pr.offeneKanten, 0, "Helm aus Stapel muss 100 % wasserdicht sein");
    assert.equal(pr.mehrfachKanten, 0);
    assert.ok(pr.volumen > 100_000);
  });

  await test("stapel.ausfuehren Rollback bei Fehler stellt Ausgangsszene sauber wieder her", async () => {
    laden(leererZustand());
    let geworfen = false;
    try {
      await rufen("stapel.ausfuehren", {
        schritte: [
          { befehl: "freiform.grundform", als: "$a", parameter: { art: "quadkugel", radius: 20 } },
          { befehl: "freiform.boolesch", parameter: { art: "abziehen", ziel: "$a", werkzeuge: ["$existiert_nicht"] } },
        ],
      });
    } catch {
      geworfen = true;
    }
    assert.equal(geworfen, true);
    assert.equal(zustand.peek().szene.objekte.size, 0, "Rollback muss angelegte Freiform-Objekte sauber zurücknehmen");
  });

  console.log(`\nAlle ${bestanden} Freiform-Fernsteuerungs-Tests bestanden.`);
