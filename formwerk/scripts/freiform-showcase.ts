// Etappe 8: Reproduzierbares Headless-Gotik-Rüstungs-Showcase („Lich-King-Würdiges Ensemble“)
// Baut über die echte Formwerk-Fernsteuerung (100 % headless/unsichtbar via Electron + SwiftShader):
//  1. Cosplay-Gliederpuppe (cosplay--figur)
//  2. Helm der Herrschaft (SubD-Schädel + scharfe Crease-Kronenzacken + Abflachen-Facetten + Runen-Falten + Kopf-Freischnitt)
//  3. Gehörnte Schädel-Schulterplatte (freiform.ausKoerper + Totenschädel-Relief + geschwungene Hörner + Schulter-Freischnitt)
//  4. Runenschwert-Parierstück mit Widderschädel (Widderschädel + eingerollte Hörner + scharfkantige Parierflügel + Klingen-Durchbruch)
// Prüft analytisch 0 offene Kanten, 0 Mehrfachkanten, Stücklisten-Volumen/Masse und 0 Kollisionen gegen die Gliederpuppe,
// speichert Freiform_Showcase_v1.6.3mf und rendert 1920×1200 ISO- und Detail-Vorschauen.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { FERN_PROTOKOLL, type Ergebnis, type Methode, type Vec3 } from "../src/fern/protokoll.ts";

const FORMWERK_DIR = fileURLToPath(new URL("..", import.meta.url));
const ZIEL_ORDNER = process.env.FORMWERK_SHOWCASE_ZIEL ?? join(tmpdir(), "formwerk-freiform-showcase");
const PROJEKT_DATEI = join(ZIEL_ORDNER, "Freiform_Showcase_v1.7.3mf");
const BILD_ISO = join(ZIEL_ORDNER, "freiform_showcase_iso.png");
const BILD_DETAIL = join(ZIEL_ORDNER, "freiform_showcase_detail.png");

mkdirSync(ZIEL_ORDNER, { recursive: true });

const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));

class FernDraht {
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: { result?: unknown; error?: { data?: { code?: string }; message: string } }) => void>();
  private s: Socket;

  constructor(s: Socket) {
    this.s = s;
    s.setEncoding("utf8");
    s.on("data", (t: string) => {
      this.rest += t;
      for (let i = this.rest.indexOf("\n"); i >= 0; i = this.rest.indexOf("\n")) {
        const zeile = this.rest.slice(0, i);
        this.rest = this.rest.slice(i + 1);
        if (!zeile.trim()) continue;
        const n = JSON.parse(zeile) as { id?: unknown };
        if (typeof n.id === "number") {
          this.wartend.get(n.id)?.(n as never);
          this.wartend.delete(n.id);
        }
      }
    });
  }

  static verbinden(pfad: string): Promise<FernDraht> {
    return new Promise((ok, nein) => {
      const s = createConnection(pfad);
      s.once("connect", () => ok(new FernDraht(s)));
      s.once("error", nein);
    });
  }

  async rufen<M extends Methode>(m: M, params: Record<string, unknown> = {}): Promise<Ergebnis<M>> {
    const id = ++this.nr;
    const r = await new Promise<{ result?: unknown; error?: { data?: { code?: string }; message: string } }>((ok) => {
      this.wartend.set(id, ok);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: m, params })}\n`);
    });
    if (r.error) throw new Error(`${m}: ${r.error.data?.code ?? "fehler"} – ${r.error.message} ${JSON.stringify(r.error.data ?? {})}`);
    return r.result as Ergebnis<M>;
  }

  schliessen() {
    this.s.end();
  }
}

interface SzeneObjektKurz {
  id: string;
  name: string;
  art: string;
  huelle?: { min: Vec3; max: Vec3 };
}

function huelleMitteGroesse(h: { min: Vec3; max: Vec3 }): { mitte: Vec3; groesse: Vec3 } {
  return {
    mitte: [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2],
    groesse: [h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]],
  };
}

async function warteAufDatei(pfad: string, fristMs = 30_000): Promise<void> {
  const ende = Date.now() + fristMs;
  while (Date.now() < ende) {
    if (existsSync(pfad)) return;
    await schlaf(150);
  }
  throw new Error(`Socket nicht erschienen innerhalb ${fristMs} ms: ${pfad}`);
}

const tempOrdner = mkdtempSync(join(tmpdir(), "formwerk-showcase-"));
const socketPfad = join(tempOrdner, "fern.sock");
const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  FORMWERK_UNSICHTBAR: "1",
  FORMWERK_NUTZERDATEN: tempOrdner,
  FORMWERK_FERN_SOCKET: socketPfad,
};
for (const k of ["ELECTRON_RUN_AS_NODE", "VITE_DEV_SERVER_URL", "FORMWERK_FERN", "FORMWERK_UI"]) delete env[k];

const electronBin = join(FORMWERK_DIR, "node_modules", ".bin", "electron");
const kind: ChildProcess = spawn(
  electronBin,
  [".", "--ozone-platform=headless", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  { cwd: FORMWERK_DIR, env, stdio: ["ignore", "pipe", "pipe"] },
);
let stderrLog = "";
kind.stderr?.on("data", (d) => { stderrLog += String(d); });

let draht: FernDraht | null = null;

try {
  console.log("Starte Formwerk headless (unsichtbar, SwiftShader WebGL) …");
  await warteAufDatei(socketPfad, 35_000);
  draht = await FernDraht.verbinden(socketPfad);

  const frist = Date.now() + 45_000;
  let bereit = false;
  while (Date.now() < frist) {
    const h = await draht.rufen("hallo", { client: "formwerk-showcase/v1.7", protokoll: FERN_PROTOKOLL, cwd: ZIEL_ORDNER });
    if (h.bereit) {
      bereit = true;
      break;
    }
    await schlaf(250);
  }
  if (!bereit) throw new Error(`Formwerk nicht bereit geworden. stderr:\n${stderrLog.slice(-1500)}`);
  console.log("Formwerk bereit.");

  const befehl = async (id: string, parameter: Record<string, unknown>, name?: string) => {
    const r = await draht!.rufen("befehl.ausfuehren", { id, parameter });
    if (name && r.neu[0]) await draht!.rufen("objekt.aendern", { ids: [r.neu[0]], name });
    return r;
  };

  // Spaltenweise 4×4-Matrix (wie Three.js): Rotation (XYZ in Grad) + Translation
  function matrixAusLage(pos: Vec3, deg: Vec3): number[] {
    const [rx, ry, rz] = deg.map((g) => (g * Math.PI) / 180) as Vec3;
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    // R = Rz * Ry * Rx
    const m00 = cz * cy;
    const m01 = cz * sy * sx - sz * cx;
    const m02 = cz * sy * cx + sz * sx;
    const m10 = sz * cy;
    const m11 = sz * sy * sx + cz * cx;
    const m12 = sz * sy * cx - cz * sx;
    const m20 = -sy;
    const m21 = cy * sx;
    const m22 = cy * cx;
    return [
      m00, m10, m20, 0,
      m01, m11, m21, 0,
      m02, m12, m22, 0,
      pos[0], pos[1], pos[2], 1,
    ];
  }

  // ── 1. Cosplay-Gliederpuppe anlegen & echte Anatomie-Koordinaten lesen ──────────────────────────────
  console.log("1/4 Erzeuge Cosplay-Gliederpuppe (cosplay--figur) …");
  await draht.rufen("erzeuger.anlegen", { art: "cosplay--figur", parameter: {} });

  const sz = (await draht.rufen("szene.lesen", { max: 200, detail: "voll" })) as unknown as { objekte: SzeneObjektKurz[] };
  const finde = (muster: RegExp) => sz.objekte.find((o) => muster.test(o.name));
  const kopf = finde(/Kopf/i);
  const hals = finde(/Hals/i);
  const rumpf = finde(/Rumpf/i);
  const schulterAnsatzL = finde(/Schulteransatz links/i);
  const schulterAnsatzR = finde(/Schulteransatz rechts/i);
  const schulterL = finde(/Schulter links/i);
  const oberarmL = finde(/Oberarm links/i);
  if (!kopf || !hals || !rumpf || !schulterAnsatzL || !schulterAnsatzR || !schulterL || !oberarmL) {
    throw new Error(`Gliederpuppen-Teile fehlen. Gefunden: ${sz.objekte.map((o) => o.name).join(", ")}`);
  }

  // Welthüllen sicher über objekt.info (detail: "voll") holen
  const puppenInfo = (await draht.rufen("objekt.info", {
    ids: [kopf.id, hals.id, rumpf.id, schulterL.id, oberarmL.id],
    detail: "voll",
  })) as unknown as {
    objekte: { objekt: { id: string; name: string }; geometrie?: { min: Vec3; max: Vec3 } | null }[];
  };
  const huelleVon = (id: string) => {
    const g = puppenInfo.objekte.find((o) => o.objekt.id === id)?.geometrie;
    if (!g) throw new Error(`Keine Geometrie-Hülle für ${id}`);
    return huelleMitteGroesse({ min: g.min, max: g.max });
  };

  // Puppenteile dezent dunkel schiefergrau färben, damit die Froststahl-Rüstung strahlt
  await draht.rufen("objekt.aendern", { ids: sz.objekte.map((o) => o.id), farbe: "#323b4a" });

  const { mitte: km, groesse: kg } = huelleVon(kopf.id);
  const { mitte: sm } = huelleVon(schulterL.id);
  const { mitte: rm } = huelleVon(rumpf.id);
  // Vorzeichen der linken Schulter (damit Schulter-Offset und Parierstück immer auf der richtigen Seite sitzen!)
  const seiteL = sm[0] < rm[0] ? -1 : 1;
  console.log(
    `  Kopf Mitte=[${km.map((x) => x.toFixed(1)).join(", ")}] Größe=[${kg.map((x) => x.toFixed(1)).join(", ")}] | ` +
    `Schulter links Mitte=[${sm.map((x) => x.toFixed(1)).join(", ")}]`,
  );

  // Hilfsfunktion: gotischen Kronenzacken / Horn bauen
  async function gotikZacke(opts: {
    groesse: Vec3;
    position: Vec3;
    drehung?: Vec3;
    biegeWinkel?: number;
    biegeRichtung?: "x" | "y" | "z";
    verjuengen?: number;
    schaerfe?: number;
    symmetrieX?: boolean;
  }): Promise<string> {
    const r = await befehl("freiform.grundform", {
      art: "quader",
      groesse: opts.groesse,
      mitte: opts.drehung ? [0, 0, 0] : opts.position,
      segmente: 4,
      subdStufe: 1,
      schaerfe: opts.schaerfe ?? 0.9,
      symmetrieX: opts.symmetrieX ?? false,
    });
    const id = r.neu[0]!;
    await befehl("freiform.verformen", { ziel: id, art: "verjuengen", faktorStart: 1, faktorEnde: opts.verjuengen ?? 0.08, achse: "z" });
    if (opts.biegeWinkel) {
      await befehl("freiform.verformen", { ziel: id, art: "biegen", winkelGrad: opts.biegeWinkel, achse: "z", biegeRichtung: opts.biegeRichtung ?? "y" });
    }
    await befehl("freiform.unterteilen", { ziel: id, stufe: 2, backen: true });
    if (opts.drehung) {
      await draht!.rufen("objekt.aendern", { ids: [id], platzierung: matrixAusLage(opts.position, opts.drehung) });
    }
    return id;
  }

  async function hornBauen(opts: {
    radius: number;
    hoehe: number;
    position: Vec3;
    biegeWinkel: number;
    biegeRichtung: "x" | "y" | "z";
    verjuengen?: number;
    drehung?: Vec3;
  }): Promise<string> {
    const r = await befehl("freiform.grundform", {
      art: "zylinder",
      radius: opts.radius,
      hoehe: opts.hoehe,
      mitte: opts.drehung ? [0, 0, 0] : opts.position,
      segmente: 8,
      subdStufe: 1,
      schaerfe: 0.25,
      symmetrieX: false,
    });
    const id = r.neu[0]!;
    await befehl("freiform.verformen", { ziel: id, art: "verjuengen", faktorStart: 1, faktorEnde: opts.verjuengen ?? 0.07, achse: "z" });
    await befehl("freiform.verformen", { ziel: id, art: "biegen", winkelGrad: opts.biegeWinkel, achse: "z", biegeRichtung: opts.biegeRichtung });
    await befehl("freiform.unterteilen", { ziel: id, stufe: 2, backen: true });
    if (opts.drehung) {
      await draht!.rufen("objekt.aendern", { ids: [id], platzierung: matrixAusLage(opts.position, opts.drehung) });
    }
    return id;
  }

  // ── 2. Helm der Herrschaft (auf dem Puppenkopf) ─────────────────────────────────────────────────────
  console.log("2/4 Modelliere „Helm der Herrschaft“ (SubD + Crease-Grate + Pinsel + Kopf-Freischnitt) …");
  const helmBasisR = await befehl("freiform.grundform", {
    art: "schaedel",
    groesse: [kg[0] * 1.28, kg[1] * 1.28, kg[2] * 1.24],
    mitte: [km[0], km[1] - 4, km[2] + 8],
    subdStufe: 1,
    symmetrieX: true,
  });
  const helmId = helmBasisR.neu[0]!;

  // Obere Krone hochziehen, scharfen Mittelgrat setzen & nach oben verjüngen
  await befehl("freiform.extrudieren", { ziel: helmId, richtung: "+z", abstand: 42, skalierung: 0.62 });
  await befehl("freiform.innenversatz", { ziel: helmId, richtung: "+z", abstand: 8, tiefe: 6 });
  await befehl("freiform.schaerfe", { ziel: helmId, richtung: "+z", wert: 0.95 });
  await befehl("freiform.schaerfe", { ziel: helmId, richtung: "-y", wert: 0.85 });
  await befehl("freiform.unterteilen", { ziel: helmId, stufe: 3, backen: true });

  // 5 ikonische gotische Kronenzacken + markante Stirn- & Wangenplatten + gebrückter Stirnreif
  const zackeMitte = await gotikZacke({
    groesse: [44, 24, 185],
    position: [km[0], km[1] - kg[1] * 0.48, km[2] + kg[2] * 0.66],
    biegeWinkel: -16,
    biegeRichtung: "y",
    verjuengen: 0.04,
    schaerfe: 1.0,
    symmetrieX: true,
  });
  const zackeL1 = await gotikZacke({
    groesse: [34, 20, 155],
    position: [km[0] - 48, km[1] - kg[1] * 0.36, km[2] + kg[2] * 0.58],
    biegeWinkel: -22,
    biegeRichtung: "x",
    verjuengen: 0.05,
    schaerfe: 1.0,
    drehung: [6, -16, -20],
  });
  const zackeR1 = await gotikZacke({
    groesse: [34, 20, 155],
    position: [km[0] + 48, km[1] - kg[1] * 0.36, km[2] + kg[2] * 0.58],
    biegeWinkel: 22,
    biegeRichtung: "x",
    verjuengen: 0.05,
    schaerfe: 1.0,
    drehung: [6, 16, 20],
  });
  const zackeL2 = await gotikZacke({
    groesse: [28, 18, 130],
    position: [km[0] - 80, km[1] - 6, km[2] + kg[2] * 0.44],
    biegeWinkel: -30,
    biegeRichtung: "x",
    verjuengen: 0.05,
    schaerfe: 0.95,
    drehung: [-8, -28, -12],
  });
  const zackeR2 = await gotikZacke({
    groesse: [28, 18, 130],
    position: [km[0] + 80, km[1] - 6, km[2] + kg[2] * 0.44],
    biegeWinkel: 30,
    biegeRichtung: "x",
    verjuengen: 0.05,
    schaerfe: 0.95,
    drehung: [-8, 28, 12],
  });
  // Geschwungene gotische Wangen-/Kieferflügel (umschließen das Gesicht dramatisch!)
  const wangeL = await gotikZacke({
    groesse: [30, 74, 155],
    position: [km[0] - kg[0] * 0.44, km[1] - 38, km[2] - 46],
    biegeWinkel: 22,
    biegeRichtung: "x",
    verjuengen: 0.22,
    schaerfe: 0.95,
    drehung: [166, 16, -22],
  });
  const wangeR = await gotikZacke({
    groesse: [30, 74, 155],
    position: [km[0] + kg[0] * 0.44, km[1] - 38, km[2] - 46],
    biegeWinkel: -22,
    biegeRichtung: "x",
    verjuengen: 0.22,
    schaerfe: 0.95,
    drehung: [166, -16, 22],
  });
  // Geschmiedeter Stirn- & Nasengrat + V-Brauen-Spange
  const stirnGrat = await gotikZacke({
    groesse: [26, 28, 92],
    position: [km[0], km[1] - kg[1] * 0.58, km[2] + 34],
    verjuengen: 0.18,
    schaerfe: 1.0,
    symmetrieX: true,
  });
  const braueL = await gotikZacke({
    groesse: [24, 24, 88],
    position: [km[0] - 38, km[1] - kg[1] * 0.56, km[2] + 32],
    biegeWinkel: 18,
    biegeRichtung: "y",
    verjuengen: 0.35,
    schaerfe: 0.95,
    drehung: [8, -72, -16],
  });
  const braueR = await gotikZacke({
    groesse: [24, 24, 88],
    position: [km[0] + 38, km[1] - kg[1] * 0.56, km[2] + 32],
    biegeWinkel: 18,
    biegeRichtung: "y",
    verjuengen: 0.35,
    schaerfe: 0.95,
    drehung: [8, 72, 16],
  });

  await befehl("freiform.boolesch", {
    art: "vereinen",
    ziel: helmId,
    werkzeuge: [zackeMitte, zackeL1, zackeR1, zackeL2, zackeR2, wangeL, wangeR, stirnGrat, braueL, braueR],
    nahtGlaettenMm: 3.5,
  });

  // 1.7: Gummi-Gitter weitet die obere Kronen-Silhouette dramatisch aus, während scharfe Zacken & Grate erhalten bleiben
  await befehl("freiform.gitter", { ziel: helmId, aktion: "anlegen", aufloesung: [3, 3, 3], symmetrieX: true });
  await befehl("freiform.gitter", { ziel: helmId, aktion: "ziehen", filter: "+z", skalierung: [1.1, 1.05, 1], symmetrieX: true });
  await befehl("freiform.gitter", { ziel: helmId, aktion: "backen" });

  // Sculpting-Pinsel auf dem Helm: kräftige Brauenwülste (auftragen), geschmiedete Wangen-Grate (kante), tiefe Eisrunen (falte)
  for (let pass = 0; pass < 2; pass++) {
    await befehl("freiform.pinsel", {
      ziel: helmId,
      pinsel: "auftragen",
      radius: 24,
      staerke: 0.9,
      symmetrieX: true,
      spline: true,
      aufOberflaecheProjizieren: true,
      bahn: [
        [14, -kg[1] * 0.58, 22],
        [38, -kg[1] * 0.52, 30],
        [64, -kg[1] * 0.38, 22],
      ],
    });
    await befehl("freiform.pinsel", {
      ziel: helmId,
      pinsel: "kante",
      radius: 26,
      staerke: 0.85,
      symmetrieX: true,
      aufOberflaecheProjizieren: true,
      bahn: [
        [54, -46, -12],
        [68, -26, -34],
        [60, -34, -58],
      ],
    });
    await befehl("freiform.pinsel", {
      ziel: helmId,
      pinsel: "falte",
      radius: 12,
      staerke: 0.9,
      symmetrieX: true,
      spline: true,
      aufOberflaecheProjizieren: true,
      bahn: [
        [16, -kg[1] * 0.56, 62],
        [30, -kg[1] * 0.50, 44],
        [52, -kg[1] * 0.42, 48],
      ],
    });
  }

  // Scharfe gotische V-Augenschlitze + unterer Kiefer-Ausschnitt + exakter Kopf-/Hals-Freischnitt (4 mm Spielraum!)
  const augeLPos: Vec3 = [km[0] - 34, km[1] - kg[1] * 0.52, km[2] + 6];
  const augeL = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [48, 95, 16],
    mitte: [0, 0, 0],
    segmente: 2,
    subdStufe: 1,
    schaerfe: 0.9,
  })).neu[0]!;
  await draht.rufen("objekt.aendern", { ids: [augeL], platzierung: matrixAusLage(augeLPos, [0, 18, -14]) });
  const augeRPos: Vec3 = [km[0] + 34, km[1] - kg[1] * 0.52, km[2] + 6];
  const augeR = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [48, 95, 16],
    mitte: [0, 0, 0],
    segmente: 2,
    subdStufe: 1,
    schaerfe: 0.9,
  })).neu[0]!;
  await draht.rufen("objekt.aendern", { ids: [augeR], platzierung: matrixAusLage(augeRPos, [0, -18, 14]) });
  const mundSchlitz = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [58, 110, 86],
    mitte: [km[0], km[1] - kg[1] * 0.48, km[2] - 64],
    segmente: 2,
    subdStufe: 1,
    schaerfe: 0.85,
  })).neu[0]!;
  const halsOeffnung = (await befehl("freiform.grundform", {
    art: "zylinder",
    radius: kg[0] * 0.54,
    hoehe: 130,
    mitte: [km[0], km[1], km[2] - kg[2] * 0.62],
    segmente: 8,
    subdStufe: 1,
  })).neu[0]!;

  await befehl("freiform.boolesch", {
    art: "abziehen",
    ziel: helmId,
    werkzeuge: [augeL, augeR, mundSchlitz, halsOeffnung],
  });
  // Exakter Gliederpuppen-Freischnitt mit 4 mm Tragespielraum (Gliederpuppe bleibt erhalten!)
  await befehl("freiform.boolesch", {
    art: "abziehen",
    ziel: helmId,
    werkzeuge: [kopf.id, hals.id, schulterAnsatzL.id, schulterAnsatzR.id],
    spielraumMm: 4,
    werkzeugeBehalten: true,
  });
  await draht.rufen("objekt.aendern", { ids: [helmId], name: "Helm der Herrschaft", farbe: "#5c6f85", werkstoff: "pla" });

  // ── 3. Gehörnte Schädel-Schulterplatte (auf linker Schulter, inkl. freiform.ausKoerper!) ─────────────
  console.log("3/4 Modelliere „Gehörnte Schädel-Schulterplatte“ (ausKoerper + Schädel + Hörner + Schulter-Freischnitt) …");
  // CAD-Kugel bei @0,0,0 erzeugen, auf die Schulter setzen und per freiform.ausKoerper in ein gleichmäßiges Freiformnetz wandeln!
  const cadSchulter = await draht.rufen("befehl.ausfuehren", {
    id: "koerper.kugel",
    antworten: ["@0,0,0", "118"],
  });
  const cadSchulterId = cadSchulter.neu[0]!;
  await draht.rufen("objekt.aendern", {
    ids: [cadSchulterId],
    platzierung: matrixAusLage([sm[0] + seiteL * 18, sm[1], sm[2] + 18], [0, 0, 0]),
  });
  const pauldronRes = await befehl("freiform.ausKoerper", {
    ziel: cadSchulterId,
    zielKantenLaengeMm: 16,
    iterationen: 1,
  });
  const pauldronId = pauldronRes.neu[0] ?? cadSchulterId;

  // Unterseite der Schulterkugel schräg abschneiden, sodass eine geschwungene gewölbte Schulterplatte entsteht
  const schulterSchnitt = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [300, 300, 170],
    mitte: [0, 0, 0],
    segmente: 2,
    subdStufe: 0,
  })).neu[0]!;
  await draht.rufen("objekt.aendern", { ids: [schulterSchnitt], platzierung: matrixAusLage([sm[0] + seiteL * 10, sm[1], sm[2] - 88], [0, seiteL * 14, 0]) });
  await befehl("freiform.boolesch", { art: "abziehen", ziel: pauldronId, werkzeuge: [schulterSchnitt] });

  // Organischer Totenschädel stolz nach vorn-außen gedreht auf der Schulterplatte!
  const schaedelId = (await befehl("freiform.grundform", {
    art: "schaedel",
    groesse: [122, 128, 146],
    mitte: [0, 0, 0],
    subdStufe: 2,
    symmetrieX: true,
  })).neu[0]!;
  await befehl("freiform.unterteilen", { ziel: schaedelId, stufe: 2, backen: true });
  await befehl("freiform.pinsel", {
    ziel: schaedelId,
    pinsel: "auftragen",
    radius: 22,
    staerke: 0.9,
    symmetrieX: true,
    spline: true,
    aufOberflaecheProjizieren: true,
    bahn: [
      [12, -54, 22],
      [34, -46, 28],
      [48, -28, 16],
    ],
  });
  await befehl("freiform.pinsel", {
    ziel: schaedelId,
    pinsel: "abflachen",
    radius: 24,
    staerke: 0.85,
    symmetrieX: true,
    aufOberflaecheProjizieren: true,
    bahn: [
      [38, -36, -12],
      [42, -22, -28],
    ],
  });
  // Tiefe Augenhöhlen & Nasenöffnung direkt im lokalen Schädel-Koordinatensystem herausschneiden (perfekt symmetrisch!)
  const sAuge1 = (await befehl("freiform.grundform", {
    art: "quadkugel",
    radius: 22,
    mitte: [-26, -54, 14],
    segmente: 3,
    subdStufe: 1,
  })).neu[0]!;
  const sAuge2 = (await befehl("freiform.grundform", {
    art: "quadkugel",
    radius: 22,
    mitte: [26, -54, 14],
    segmente: 3,
    subdStufe: 1,
  })).neu[0]!;
  const sNase = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [18, 40, 28],
    mitte: [0, -56, -14],
    segmente: 2,
    subdStufe: 1,
  })).neu[0]!;
  await befehl("freiform.boolesch", { art: "abziehen", ziel: schaedelId, werkzeuge: [sAuge1, sAuge2, sNase] });
  // Jetzt fertig modellierten Schädel prominent nach vorn-außen (-Y/+X) auf die Schulter setzen!
  await draht.rufen("objekt.aendern", {
    ids: [schaedelId],
    platzierung: matrixAusLage([sm[0] + seiteL * 64, sm[1] - 62, sm[2] + 30], [10, seiteL * 14, seiteL * 24]),
  });

  // Zwei große, kraftvoll geschwungene, hoch aufragende Dämonenhörner über dem Schulterschädel
  const horn1 = await hornBauen({
    radius: 28,
    hoehe: 235,
    position: [sm[0] + seiteL * 42, sm[1] - 58, sm[2] + 128],
    biegeWinkel: seiteL * 72,
    biegeRichtung: "x",
    verjuengen: 0.05,
    drehung: [18, seiteL * 16, seiteL * 14],
  });
  const horn2 = await hornBauen({
    radius: 28,
    hoehe: 235,
    position: [sm[0] + seiteL * 92, sm[1] + 22, sm[2] + 124],
    biegeWinkel: seiteL * 78,
    biegeRichtung: "x",
    verjuengen: 0.05,
    drehung: [-16, seiteL * 26, -seiteL * 18],
  });
  // Gotischer Mittelkamm & geschmiedeter Schulterrand-Wulst
  const kamm = await gotikZacke({
    groesse: [36, 155, 96],
    position: [sm[0] + seiteL * 24, sm[1], sm[2] + 132],
    verjuengen: 0.1,
    schaerfe: 1.0,
    drehung: [0, seiteL * 16, 0],
  });
  const randReif = (await befehl("freiform.grundform", {
    art: "torus",
    radius: 112,
    rohrRadius: 16,
    mitte: [0, 0, 0],
    segmente: 16,
    subdStufe: 1,
    schaerfe: 0.7,
  })).neu[0]!;
  await draht.rufen("objekt.aendern", {
    ids: [randReif],
    platzierung: matrixAusLage([sm[0] + seiteL * 18, sm[1], sm[2] + 12], [0, seiteL * 14, 0]),
  });

  await befehl("freiform.boolesch", {
    art: "vereinen",
    ziel: pauldronId,
    werkzeuge: [schaedelId, horn1, horn2, kamm, randReif],
    nahtGlaettenMm: 3.5,
  });

  // 1.7: Geschmiedete Rüstungsgrate (kante) & Runenfurchen auf der Schulterplatte
  await befehl("freiform.pinsel", {
    ziel: pauldronId,
    pinsel: "kante",
    radius: 30,
    staerke: 0.85,
    aufOberflaecheProjizieren: true,
    bahn: [
      [seiteL * 52, -35, 55],
      [seiteL * 68, 0, 65],
      [seiteL * 52, 35, 55],
    ],
  });
  await befehl("freiform.pinsel", {
    ziel: pauldronId,
    pinsel: "falte",
    radius: 11,
    staerke: 0.85,
    spline: true,
    aufOberflaecheProjizieren: true,
    bahn: [
      [seiteL * 42, -62, 52],
      [seiteL * 68, -28, 72],
      [seiteL * 68, 28, 72],
      [seiteL * 42, 62, 52],
    ],
  });

  // 1.7: Elastisches Anschmiegen mit 4 mm Polsterabstand an Schulter & Rumpf (erhält äußeres Relief!) + sauberer Freischnitt
  await befehl("freiform.anschmiegen", {
    ziel: pauldronId,
    hindernisse: [schulterAnsatzL.id, schulterL.id, oberarmL.id, rumpf.id],
    abstandMm: 4,
    modus: "schutz",
  });

  // Exakter Freischnitt gegen Schulteransatz, Schulter, Oberarm & Rumpf (4 mm Spielraum → 0 Kollisionen!)
  await befehl("freiform.boolesch", {
    art: "abziehen",
    ziel: pauldronId,
    werkzeuge: [schulterAnsatzL.id, schulterL.id, oberarmL.id, rumpf.id],
    spielraumMm: 4,
    werkzeugeBehalten: true,
  });
  await draht.rufen("objekt.aendern", { ids: [pauldronId], name: "Gehörnte Schädel-Schulterplatte", farbe: "#4f6278", werkstoff: "pla" });

  // ── 4. Runenschwert-Parierstück mit Widderschädel („Frostgram-Parierstück“) ─────────────────────────
  console.log("4/4 Modelliere „Frostgram-Parierstück“ mit Widderschädel, Widderhörnern & Brücken-Durchbruch …");
  // Prominent auf der gegenüberliegenden Seite neben der Figur (klar frei vom rechten Arm → 0 Kollisionen!)
  const pX = rm[0] - seiteL * 540;
  const pY = rm[1] - 110;
  const pZ = sm[2] + 35;

  const widderId = (await befehl("freiform.grundform", {
    art: "schaedel",
    groesse: [110, 120, 145],
    mitte: [pX, pY, pZ],
    subdStufe: 1,
    symmetrieX: true,
  })).neu[0]!;
  // Schnauze nach unten verjüngen & scharfe Nasen-/Stirnkante setzen
  await befehl("freiform.schaerfe", { ziel: widderId, richtung: "-y", wert: 0.85 });
  await befehl("freiform.verformen", { ziel: widderId, art: "verjuengen", faktorStart: 1, faktorEnde: 0.48, achse: "z" });
  await befehl("freiform.unterteilen", { ziel: widderId, stufe: 2, backen: true });
  await befehl("freiform.pinsel", {
    ziel: widderId,
    pinsel: "auftragen",
    radius: 18,
    staerke: 0.85,
    symmetrieX: true,
    spline: true,
    bahn: [
      [10, -48, 20],
      [28, -42, 26],
      [42, -24, 14],
    ],
  });
  await befehl("freiform.pinsel", {
    ziel: widderId,
    pinsel: "abflachen",
    radius: 22,
    staerke: 0.85,
    symmetrieX: true,
    bahn: [
      [26, -42, -18],
      [22, -38, -42],
    ],
  });

  // Zwei kraftvoll eingerollte Widderhörner
  const wHornL = await hornBauen({
    radius: 24,
    hoehe: 175,
    position: [pX - 58, pY + 8, pZ + 52],
    biegeWinkel: -125,
    biegeRichtung: "x",
    verjuengen: 0.14,
    drehung: [18, -58, -14],
  });
  const wHornR = await hornBauen({
    radius: 24,
    hoehe: 175,
    position: [pX + 58, pY + 8, pZ + 52],
    biegeWinkel: 125,
    biegeRichtung: "x",
    verjuengen: 0.14,
    drehung: [18, 58, 14],
  });

  // Zwei geschwungene gotische Parierflügel mit messerscharfem Crease-Mittelgrat (1.0)
  const fluegelL = await gotikZacke({
    groesse: [46, 36, 210],
    position: [pX - 125, pY + 6, pZ + 12],
    biegeWinkel: 34,
    biegeRichtung: "x",
    verjuengen: 0.12,
    schaerfe: 1.0,
    drehung: [0, -76, 8],
  });
  const fluegelR = await gotikZacke({
    groesse: [46, 36, 210],
    position: [pX + 125, pY + 6, pZ + 12],
    biegeWinkel: -34,
    biegeRichtung: "x",
    verjuengen: 0.12,
    schaerfe: 1.0,
    drehung: [0, 76, -8],
  });
  // Schlanker, scharf facettierter Runenklingen-Ansatz mit gotischem Brücken-Durchbruch (χ: 2 → 0, glatt verrundet!)
  const klingenAnsatz = await gotikZacke({
    groesse: [62, 18, 175],
    position: [pX, pY + 4, pZ + 125],
    verjuengen: 0.42,
    schaerfe: 1.0,
    symmetrieX: true,
  });

  // Gotischer Runen-Durchbruchbogen über dem Widderschädel mit echter freiform.bruecke-Topologie (χ: 2 → 0!)
  const runenRahmen = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [68, 22, 46],
    mitte: [pX, pY + 2, pZ + 72],
    segmente: 3,
    subdStufe: 1,
    schaerfe: 0.4,
  })).neu[0]!;
  await befehl("freiform.bruecke", { ziel: runenRahmen, vonTreffer: [0, -11, 0], nachTreffer: [0, 11, 0] });
  await befehl("freiform.unterteilen", { ziel: runenRahmen, stufe: 2, backen: true });

  await befehl("freiform.boolesch", {
    art: "vereinen",
    ziel: widderId,
    werkzeuge: [wHornL, wHornR, fluegelL, fluegelR, klingenAnsatz, runenRahmen],
  });

  // Tiefe Widder-Augenhöhlen + Nasenschlitz + Erl-/Griff-Steckdurchbruch (Abzug)
  const wAugeL = (await befehl("freiform.grundform", {
    art: "quadkugel",
    radius: 20,
    mitte: [pX - 24, pY - 48, pZ + 10],
    segmente: 3,
    subdStufe: 1,
  })).neu[0]!;
  const wAugeR = (await befehl("freiform.grundform", {
    art: "quadkugel",
    radius: 20,
    mitte: [pX + 24, pY - 48, pZ + 10],
    segmente: 3,
    subdStufe: 1,
  })).neu[0]!;
  const erlSchlitz = (await befehl("freiform.grundform", {
    art: "quader",
    groesse: [24, 14, 70],
    mitte: [pX, pY + 4, pZ - 78],
    segmente: 2,
    subdStufe: 0,
  })).neu[0]!;
  await befehl("freiform.boolesch", { art: "abziehen", ziel: widderId, werkzeuge: [wAugeL, wAugeR, erlSchlitz] });

  // Eingezogene Frost-Runenfurchen auf beiden Parierflügeln (symmetrieX)
  await befehl("freiform.pinsel", {
    ziel: widderId,
    pinsel: "falte",
    radius: 10,
    staerke: 0.9,
    symmetrieX: true,
    spline: true,
    aufOberflaecheProjizieren: true,
    bahn: [
      [58, -14, 16],
      [112, -12, 24],
      [168, -10, 38],
    ],
  });
  await draht.rufen("objekt.aendern", { ids: [widderId], name: "Frostgram-Parierstück (Widderschädel)", farbe: "#687e96", werkstoff: "pla" });

  // ── 5. Analytische Qualitätsprüfung: Wasserdichtigkeit, Stückliste & 0 Kollisionen! ─────────────────
  console.log("Prüfe Wasserdichtigkeit, Stückliste und Kollisionsfreiheit gegen Gliederpuppe …");
  const infos = (await draht.rufen("objekt.info", { ids: [helmId, pauldronId, widderId], detail: "voll" })) as unknown as {
    objekte: {
      objekt: { id: string; name: string };
      netz?: { dreiecke: number; offeneKanten: number; mehrfachKanten: number; dicht: boolean; volumen?: number };
    }[];
  };
  for (const o of infos.objekte) {
    assert.ok(o.netz, `Netz-Info fehlt für ${o.objekt.name}`);
    const vol = o.netz.volumen ?? 0;
    console.log(
      `  ✓ ${o.objekt.name}: ${o.netz.dreiecke} Dreiecke, Volumen ${(vol / 1000).toFixed(1)} cm³, ` +
      `offeneKanten=${o.netz.offeneKanten}, mehrfachKanten=${o.netz.mehrfachKanten}, dicht=${o.netz.dicht}`,
    );
    assert.equal(o.netz.offeneKanten, 0, `${o.objekt.name}: offene Kanten!`);
    assert.equal(o.netz.mehrfachKanten, 0, `${o.objekt.name}: Mehrfachkanten!`);
    assert.equal(o.netz.dicht, true, `${o.objekt.name}: nicht wasserdicht!`);
    assert.ok(vol > 10_000, `${o.objekt.name}: Volumen zu klein`);
  }

  const bom = await draht.rufen("baugruppe.lesen", { mitStueckliste: true, umfang: "alle" });
  const ruestungPos = (bom.stueckliste?.positionen ?? []).filter((p) =>
    p.name.includes("Helm") || p.name.includes("Schulterplatte") || p.name.includes("Parierstück"),
  );
  assert.equal(ruestungPos.length, 3, `Alle 3 Rüstungsteile müssen in der Stückliste stehen: ${JSON.stringify(ruestungPos)}`);
  for (const p of ruestungPos) {
    console.log(`  BOM: ${p.name} -> ${p.volumenCm3.toFixed(1)} cm³, ${p.einzelMasseG?.toFixed(0)} g (${p.werkstoffName})`);
    assert.ok(p.volumenCm3 > 10 && (p.einzelMasseG ?? 0) > 10);
  }

  const koll = await draht.rufen("kollisionen.pruefen", {
    a: [helmId, pauldronId, widderId],
    b: "rest",
  });
  console.log(`  Kollisionsprüfung Rüstung ↔ Gliederpuppe: ${koll.kollisionen} Kollisionen (${koll.paare} nahe Paare geprüft)`);
  if (koll.kollisionen > 0) {
    console.error("  Unerwartete Kollisionen:", JSON.stringify(koll.befunde, null, 2));
  }
  assert.equal(koll.kollisionen, 0, "Rüstungs-Showcase muss 0 Kollisionen mit der Gliederpuppe haben!");

  // ── 6. Projekt als verlustfreie .3mf speichern & verifizieren ────────────────────────────────────────
  await draht.rufen("projekt.speichern", { pfad: PROJEKT_DATEI, ueberschreiben: true });
  assert.ok(existsSync(PROJEKT_DATEI) && statSync(PROJEKT_DATEI).size > 50_000, ".3mf nicht gespeichert");
  const zipInhalt = unzipSync(new Uint8Array(readFileSync(PROJEKT_DATEI)));
  assert.ok("Metadata/formwerk.json" in zipInhalt, "Metadata/formwerk.json fehlt in .3mf");
  assert.ok("3D/3dmodel.model" in zipInhalt, "3D/3dmodel.model (Slicer-Netz) fehlt in .3mf");
  console.log(`✓ .3mf gespeichert: ${PROJEKT_DATEI} (${(statSync(PROJEKT_DATEI).size / 1024).toFixed(0)} KB)`);

  // ── 7. Hochauflösende Vorschau-Renderings (1920×1200) ────────────────────────────────────────────────
  await draht.rufen("auswahl.setzen", { objekte: [] });

  // ISO-Hero-Ansicht: Oberkörper + voller Helm der Herrschaft (mit Kronenspitzen!) + Gehörnte Schädel-Schulterplatte + Frostgram-Parierstück
  const isoZiel: Vec3 = [km[0] - seiteL * 110, km[1] - 20, sm[2] + 150];
  const isoPos: Vec3 = [km[0] + seiteL * 190, km[1] - 1380, sm[2] + 340];
  await draht.rufen("ansicht.kamera", { position: isoPos, ziel: isoZiel });
  const bIso = await draht.rufen("ansicht.bild", { breite: 1920, hoehe: 1200, ansicht: "aktuell", bett: false });
  assert.ok(bIso.png, "ISO-PNG fehlt");
  writeFileSync(BILD_ISO, Buffer.from(bIso.png, "base64"));
  console.log(`✓ ISO-Rendering gespeichert: ${BILD_ISO} (${(statSync(BILD_ISO).size / 1024).toFixed(0)} KB)`);

  // Detail-Nahaufnahme: Helm der Herrschaft (komplette Krone!) + Gehörnte Schädel-Schulterplatte (Schädel + Hörner) nah im Bild
  const detZiel: Vec3 = [km[0] + seiteL * 115, km[1] - 25, km[2] - 25];
  const detPos: Vec3 = [km[0] + seiteL * 340, km[1] - 780, km[2] + 135];
  await draht.rufen("ansicht.kamera", { position: detPos, ziel: detZiel });
  const bDet = await draht.rufen("ansicht.bild", { breite: 1920, hoehe: 1200, ansicht: "aktuell", bett: false });
  assert.ok(bDet.png, "Detail-PNG fehlt");
  writeFileSync(BILD_DETAIL, Buffer.from(bDet.png, "base64"));
  console.log(`✓ Detail-Rendering gespeichert: ${BILD_DETAIL} (${(statSync(BILD_DETAIL).size / 1024).toFixed(0)} KB)`);

  console.log("\nFreiform-Showcase v1.6 erfolgreich erstellt, geprüft und gerendert!");
} finally {
  draht?.schliessen();
  await schlaf(400);
  if (!kind.killed) kind.kill("SIGTERM");
  rmSync(tempOrdner, { recursive: true, force: true });
}
