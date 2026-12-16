// Normteil-Bibliothek (Etappe 3b Voll-CAD):
// Erzeugt maßhaltige DIN/ISO-Normteile als wiederverwendbare Komponenten (oder Einzelkörper) mit passendem
// Werkstoff: ISO 4762 Zylinderkopfschrauben, ISO 10642 Senkkopfschrauben, ISO 4032 Sechskantmuttern,
// ISO 7089 Unterlegscheiben, DIN 625 Kugellager und T-Nut-Aluprofile (2020/2040/3030/4040).

import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { GROESSEN, NORMTEILE, type Groesse } from "../daten/normteile.ts";
import { werkstoffVon } from "../daten/werkstoffe.ts";
import type { Ebene, Handle, KernV2, Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
import { invers, matMal, verschiebung } from "./mathe.ts";

export const NORMTEIL_ID = "normteil.einfuegen";

export type NormteilArt =
  | "schraube_zylinder"
  | "schraube_senkkopf"
  | "mutter"
  | "scheibe"
  | "kugellager"
  | "aluprofil"
  | "einschmelzmutter"
  | "nema"
  | "linearfuehrung"
  | "gt2_riemenscheibe"
  | "hammermutter";

export const KUGELLAGER_TABELLE: Readonly<Record<string, { d: number; D: number; B: number }>> = {
  "608": { d: 8, D: 22, B: 7 },
  "625": { d: 5, D: 16, B: 5 },
  "6000": { d: 10, D: 26, B: 8 },
  "6001": { d: 12, D: 28, B: 8 },
  "6200": { d: 10, D: 30, B: 9 },
  "6201": { d: 12, D: 32, B: 10 },
  "6800": { d: 10, D: 19, B: 5 },
  MR105: { d: 5, D: 10, B: 4 },
};

export const ALUPROFIL_TABELLE: Readonly<Record<string, { b: number; h: number; nutB: number; nutT: number; lochD: number }>> = {
  "2020": { b: 20, h: 20, nutB: 6, nutT: 5.5, lochD: 5 },
  "2040": { b: 20, h: 40, nutB: 6, nutT: 5.5, lochD: 5 },
  "3030": { b: 30, h: 30, nutB: 8, nutT: 8, lochD: 7.3 },
  "4040": { b: 40, h: 40, nutB: 8, nutT: 10, lochD: 10 },
};

export const EINSCHMELZMUTTER_TABELLE: Readonly<Record<string, { dAussen: number; dBund: number; dKern: number; laenge: number; steigung: number; dNenn: number }>> = {
  M2: { dAussen: 3.6, dBund: 3.1, dKern: 1.6, laenge: 4.0, steigung: 0.4, dNenn: 2 },
  "M2.5": { dAussen: 4.6, dBund: 3.9, dKern: 2.05, laenge: 5.7, steigung: 0.45, dNenn: 2.5 },
  M3: { dAussen: 4.6, dBund: 4.0, dKern: 2.5, laenge: 5.7, steigung: 0.5, dNenn: 3 },
  M4: { dAussen: 6.3, dBund: 5.6, dKern: 3.3, laenge: 8.1, steigung: 0.7, dNenn: 4 },
  M5: { dAussen: 7.1, dBund: 6.4, dKern: 4.2, laenge: 9.5, steigung: 0.8, dNenn: 5 },
  M6: { dAussen: 8.3, dBund: 7.6, dKern: 5.0, laenge: 12.7, steigung: 1.0, dNenn: 6 },
};

export const NEMA_TABELLE: Readonly<
  Record<string, { b: number; lochAbst: number; lochD: number; bundD: number; bundH: number; welleD: number; welleL: number; defaultL: number }>
> = {
  NEMA14: { b: 35.2, lochAbst: 26, lochD: 2.5, bundD: 22, bundH: 2, welleD: 5, welleL: 20, defaultL: 34 },
  NEMA17: { b: 42.3, lochAbst: 31, lochD: 2.5, bundD: 22, bundH: 2, welleD: 5, welleL: 24, defaultL: 40 },
  NEMA23: { b: 56.4, lochAbst: 47.14, lochD: 4.2, bundD: 38.1, bundH: 1.6, welleD: 6.35, welleL: 21, defaultL: 56 },
};

export const MGN_TABELLE: Readonly<
  Record<string, { schieneB: number; schieneH: number; wagenB: number; wagenL: number; gesamtH: number; lochX: number; lochY: number; lochD: number; schieneTeilung: number; schieneLochD: number }>
> = {
  MGN9H: { schieneB: 9, schieneH: 6.5, wagenB: 20, wagenL: 39.9, gesamtH: 10, lochX: 15, lochY: 16, lochD: 2.5, schieneTeilung: 20, schieneLochD: 3.5 },
  MGN12H: { schieneB: 12, schieneH: 8, wagenB: 27, wagenL: 45.4, gesamtH: 13, lochX: 20, lochY: 20, lochD: 2.5, schieneTeilung: 25, schieneLochD: 3.5 },
  MGN12C: { schieneB: 12, schieneH: 8, wagenB: 27, wagenL: 34.7, gesamtH: 13, lochX: 20, lochY: 15, lochD: 2.5, schieneTeilung: 25, schieneLochD: 3.5 },
  MGN15H: { schieneB: 15, schieneH: 10, wagenB: 32, wagenL: 58.8, gesamtH: 16, lochX: 25, lochY: 25, lochD: 2.5, schieneTeilung: 40, schieneLochD: 3.5 },
};

export const GT2_TABELLE: Readonly<Record<string, { z: number; bohrung: number; nabeD: number; nabeH: number }>> = {
  "16T": { z: 16, bohrung: 5, nabeD: 13, nabeH: 6 },
  "20T": { z: 20, bohrung: 5, nabeD: 16, nabeH: 6 },
  "20T-8": { z: 20, bohrung: 8, nabeD: 16, nabeH: 6 },
  "32T": { z: 32, bohrung: 5, nabeD: 20, nabeH: 7 },
  "40T": { z: 40, bohrung: 8, nabeD: 24, nabeH: 7 },
  "60T": { z: 60, bohrung: 8, nabeD: 28, nabeH: 8 },
};

export const HAMMERMUTTER_TABELLE: Readonly<
  Record<string, { profil: string; gewindeD: number; breite: number; tiefe: number; hGesamt: number; stegB: number; stegH: number }>
> = {
  "2020-M3": { profil: "2020", gewindeD: 2.5, breite: 10, tiefe: 5.8, hGesamt: 4.5, stegB: 5.6, stegH: 1.4 },
  "2020-M4": { profil: "2020", gewindeD: 3.3, breite: 10, tiefe: 5.8, hGesamt: 4.5, stegB: 5.6, stegH: 1.4 },
  "2020-M5": { profil: "2020", gewindeD: 4.2, breite: 10, tiefe: 5.8, hGesamt: 4.5, stegB: 5.6, stegH: 1.4 },
  "3030-M5": { profil: "3030", gewindeD: 4.2, breite: 16, tiefe: 7.8, hGesamt: 6.2, stegB: 7.6, stegH: 2.0 },
  "3030-M6": { profil: "3030", gewindeD: 5.0, breite: 16, tiefe: 7.8, hGesamt: 6.2, stegB: 7.6, stegH: 2.0 },
  "4040-M6": { profil: "4040", gewindeD: 5.0, breite: 19.5, tiefe: 7.8, hGesamt: 7.5, stegB: 7.6, stegH: 2.2 },
};

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const XY: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };

async function sechskantPrisma(kern: KernV2, sw: number, hoehe: number, z0: number, temp: Handle[], signal?: AbortSignal): Promise<Handle> {
  const rUmkreis = sw / Math.sqrt(3);
  const punkte: Vec3[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    punkte.push([rUmkreis * Math.cos(a), rUmkreis * Math.sin(a), z0]);
  }
  const k = (await kern.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } }, { signal })).kurve;
  temp.push(k);
  const regs = (await kern.anfrage("regionen", { ebene: { ...XY, ursprung: [0, 0, z0] }, kurven: [k] }, { signal })).regionen;
  temp.push(...regs);
  const p = (await kern.anfrage("hochziehen", { profil: regs[0], hoehe, richtung: [0, 0, 1] }, { signal })).koerper;
  return p;
}

async function normteilGeometrie(
  kern: KernV2,
  art: NormteilArt,
  groesse: string,
  laenge: number,
  mitGewinde: boolean,
  signal?: AbortSignal,
): Promise<{ handle: Handle; name: string; werkstoffId: string }> {
  const temp: Handle[] = [];
  try {
    if (art === "schraube_zylinder" || art === "schraube_senkkopf") {
      const gKey = GROESSEN.find((x) => x.toUpperCase() === groesse.toUpperCase()) as Groesse | undefined;
      if (!gKey) throw fehler(tr`Unbekannte Schraubengröße „${groesse}“ (erlaubt: M2–M8)`);
      const norm = NORMTEILE[gKey];
      const L = Math.max(4, Math.min(120, laenge));

      // Schaft (optional mit echtem 3D-Gewinde)
      const schaft = mitGewinde
        ? (
            await kern.anfrage(
              "gewinde",
              { art: "aussen", basis: [0, 0, 0], achse: [0, 0, 1], durchmesser: norm.d, steigung: norm.steigung, laenge: L },
              { signal },
            )
          ).koerper
        : (
            await kern.anfrage(
              "primitiv",
              { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: norm.d / 2, hoehe: L } },
              { signal },
            )
          ).koerper;
      temp.push(schaft);

      let kopf: Handle;
      let kopfTopZ: number;
      if (art === "schraube_zylinder") {
        const zk = norm.zylinderkopf!;
        kopf = (
          await kern.anfrage(
            "primitiv",
            { def: { art: "zylinder", basis: [0, 0, L], achse: [0, 0, 1], radius: zk.dk / 2, hoehe: zk.k } },
            { signal },
          )
        ).koerper;
        kopfTopZ = L + zk.k;
      } else {
        const sk = norm.senkkopf!;
        kopf = (
          await kern.anfrage(
            "primitiv",
            { def: { art: "kegel", basis: [0, 0, L], achse: [0, 0, 1], radius1: norm.d / 2, radius2: sk.dk / 2, hoehe: sk.k } },
            { signal },
          )
        ).koerper;
        kopfTopZ = L + sk.k;
      }
      temp.push(kopf);
      const vereint = (await kern.anfrage("boolean", { art: "vereinen", ziel: schaft, werkzeuge: [kopf] }, { signal })).koerper;
      temp.push(vereint);

      // Innensechskant-Antrieb oben in den Kopf schneiden
      const inbusSw = Math.max(1.5, norm.d * 0.75);
      const inbusT = Math.max(0.8, (kopfTopZ - L) * 0.6);
      const inbus = await sechskantPrisma(kern, inbusSw, inbusT + 0.5, kopfTopZ - inbusT, temp, signal);
      temp.push(inbus);
      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: vereint, werkzeuge: [inbus] }, { signal })).koerper;
      const prefix = art === "schraube_zylinder" ? "ISO 4762" : "ISO 10642";
      return { handle: fertig, name: `${prefix} ${gKey}×${L}${mitGewinde ? " (3D)" : ""}`, werkstoffId: "edelstahl" };
    }

    if (art === "mutter") {
      const gKey = GROESSEN.find((x) => x.toUpperCase() === groesse.toUpperCase()) as Groesse | undefined;
      if (!gKey) throw fehler(tr`Unbekannte Muttergröße „${groesse}“ (erlaubt: M2–M8)`);
      const norm = NORMTEILE[gKey];
      const mut = norm.mutter!;
      const aussen = await sechskantPrisma(kern, mut.sw, mut.m, 0, temp, signal);
      temp.push(aussen);
      let fertig: Handle;
      if (mitGewinde) {
        fertig = (
          await kern.anfrage(
            "gewinde",
            { art: "innen", basis: [0, 0, 0], achse: [0, 0, 1], durchmesser: norm.d, steigung: norm.steigung, laenge: mut.m, koerper: aussen },
            { signal },
          )
        ).koerper;
      } else {
        const loch = (
          await kern.anfrage(
            "primitiv",
            { def: { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: (norm.kernloch ?? norm.d * 0.8) / 2, hoehe: mut.m + 1 } },
            { signal },
          )
        ).koerper;
        temp.push(loch);
        fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: aussen, werkzeuge: [loch] }, { signal })).koerper;
      }
      return { handle: fertig, name: `ISO 4032 ${gKey}${mitGewinde ? " (3D)" : ""}`, werkstoffId: "edelstahl" };
    }

    if (art === "scheibe") {
      const gKey = GROESSEN.find((x) => x.toUpperCase() === groesse.toUpperCase()) as Groesse | undefined;
      if (!gKey) throw fehler(tr`Unbekannte Scheibengröße „${groesse}“ (erlaubt: M2–M8)`);
      const norm = NORMTEILE[gKey];
      const sch = norm.scheibe!;
      const aussen = (
        await kern.anfrage(
          "primitiv",
          { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: sch.d2 / 2, hoehe: sch.h } },
          { signal },
        )
      ).koerper;
      temp.push(aussen);
      const loch = (
        await kern.anfrage(
          "primitiv",
          { def: { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: (norm.durchgang?.mittel ?? norm.d + 0.3) / 2, hoehe: sch.h + 1 } },
          { signal },
        )
      ).koerper;
      temp.push(loch);
      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: aussen, werkzeuge: [loch] }, { signal })).koerper;
      return { handle: fertig, name: `ISO 7089 ${gKey}`, werkstoffId: "edelstahl" };
    }

    if (art === "kugellager") {
      const lKey = Object.keys(KUGELLAGER_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      if (!lKey) throw fehler(tr`Unbekanntes Kugellager „${groesse}“ (z. B. 608, 625, 6000)`);
      const kl = KUGELLAGER_TABELLE[lKey];
      const aussen = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: kl.D / 2, hoehe: kl.B } }, { signal })
      ).koerper;
      temp.push(aussen);
      const bohrung = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: kl.d / 2, hoehe: kl.B + 1 } }, { signal })
      ).koerper;
      temp.push(bohrung);
      // Abgesetzte Dichtungs-/Käfignuten oben & unten für typische Lager-Optik
      const rMitte = (kl.D + kl.d) / 4;
      const nutR1 = Math.max(kl.d / 2 + 0.8, rMitte - (kl.D - kl.d) * 0.14);
      const nutR2 = Math.min(kl.D / 2 - 0.8, rMitte + (kl.D - kl.d) * 0.14);
      const nutT = Math.min(0.8, kl.B * 0.14);
      const ringWerkzeuge: Handle[] = [bohrung];
      if (nutR2 > nutR1 + 0.3 && nutT > 0.15) {
        for (const zStart of [-0.1, kl.B - nutT]) {
          const rA = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, zStart], achse: [0, 0, 1], radius: nutR2, hoehe: nutT + 0.1 } }, { signal })).koerper;
          const rI = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, zStart - 0.1], achse: [0, 0, 1], radius: nutR1, hoehe: nutT + 0.3 } }, { signal })).koerper;
          temp.push(rA, rI);
          const ring = (await kern.anfrage("boolean", { art: "abziehen", ziel: rA, werkzeuge: [rI] }, { signal })).koerper;
          temp.push(ring);
          ringWerkzeuge.push(ring);
        }
      }
      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: aussen, werkzeuge: ringWerkzeuge }, { signal })).koerper;
      return { handle: fertig, name: `DIN 625 ${lKey}`, werkstoffId: "stahl" };
    }

    if (art === "einschmelzmutter") {
      const eKey = Object.keys(EINSCHMELZMUTTER_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      if (!eKey) throw fehler(tr`Unbekannte Einschmelzmutter-Größe „${groesse}“ (erlaubt: M2–M6)`);
      const em = EINSCHMELZMUTTER_TABELLE[eKey];
      const hBund = Math.min(1.4, em.laenge * 0.25);
      const bund = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: em.dBund / 2, hoehe: hBund + 0.2 } }, { signal })
      ).koerper;
      const haupt = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, hBund], achse: [0, 0, 1], radius: em.dAussen / 2, hoehe: em.laenge - hBund } }, { signal })
      ).koerper;
      temp.push(bund, haupt);
      const roh = (await kern.anfrage("boolean", { art: "vereinen", ziel: bund, werkzeuge: [haupt] }, { signal })).koerper;
      temp.push(roh);

      // Mittlerer Rändel-Einstich als Ringnut
      const nutZ = hBund + (em.laenge - hBund) * 0.4;
      const nutH = Math.max(0.6, (em.laenge - hBund) * 0.2);
      const nutA = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, nutZ], achse: [0, 0, 1], radius: em.dAussen / 2 + 0.4, hoehe: nutH } }, { signal })).koerper;
      const nutI = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, nutZ - 0.1], achse: [0, 0, 1], radius: em.dBund / 2, hoehe: nutH + 0.2 } }, { signal })).koerper;
      temp.push(nutA, nutI);
      const ring = (await kern.anfrage("boolean", { art: "abziehen", ziel: nutA, werkzeuge: [nutI] }, { signal })).koerper;
      temp.push(ring);
      const mitNut = (await kern.anfrage("boolean", { art: "abziehen", ziel: roh, werkzeuge: [ring] }, { signal })).koerper;
      temp.push(mitNut);

      let fertig: Handle;
      if (mitGewinde && em.dNenn >= 3) {
        fertig = (
          await kern.anfrage(
            "gewinde",
            { art: "innen", basis: [0, 0, 0], achse: [0, 0, 1], durchmesser: em.dNenn, steigung: em.steigung, laenge: em.laenge, koerper: mitNut },
            { signal },
          )
        ).koerper;
      } else {
        const loch = (
          await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: em.dKern / 2, hoehe: em.laenge + 1 } }, { signal })
        ).koerper;
        temp.push(loch);
        fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: mitNut, werkzeuge: [loch] }, { signal })).koerper;
      }
      return { handle: fertig, name: `Heat-Set ${eKey}×${em.laenge}${mitGewinde && em.dNenn >= 3 ? " (3D)" : ""}`, werkstoffId: "messing" }; // sprache: fest
    }

    if (art === "nema") {
      const nKey = Object.keys(NEMA_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      if (!nKey) throw fehler(tr`Unbekannter Schrittmotor „${groesse}“ (erlaubt: NEMA14, NEMA17, NEMA23)`);
      const nm = NEMA_TABELLE[nKey];
      const L = Math.max(20, Math.min(120, laenge));
      const gehaeuse = (
        await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-nm.b / 2, -nm.b / 2, 0], groesse: [nm.b, nm.b, L] } }, { signal })
      ).koerper;
      const bund = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, L - 0.1], achse: [0, 0, 1], radius: nm.bundD / 2, hoehe: nm.bundH + 0.1 } }, { signal })
      ).koerper;
      const welle = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, L + nm.bundH - 0.2], achse: [0, 0, 1], radius: nm.welleD / 2, hoehe: nm.welleL + 0.2 } }, { signal })
      ).koerper;
      temp.push(gehaeuse, bund, welle);
      const vereint = (await kern.anfrage("boolean", { art: "vereinen", ziel: gehaeuse, werkzeuge: [bund, welle] }, { signal })).koerper;
      temp.push(vereint);

      const abzuege: Handle[] = [];
      const hAbst = nm.lochAbst / 2;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const loch = (
            await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [sx * hAbst, sy * hAbst, L - 5], achse: [0, 0, 1], radius: nm.lochD / 2, hoehe: 6 } }, { signal })
          ).koerper;
          temp.push(loch);
          abzuege.push(loch);
        }
      }
      // D-Abflachung an den oberen 70 % der Motorwelle
      const flachL = nm.welleL * 0.7;
      const flachZ = L + nm.bundH + nm.welleL - flachL;
      const flachBox = (
        await kern.anfrage(
          "primitiv",
          { def: { art: "quader", ecke: [nm.welleD / 2 - 0.5, -nm.welleD, flachZ], groesse: [nm.welleD, nm.welleD * 2, flachL + 1] } },
          { signal },
        )
      ).koerper;
      temp.push(flachBox);
      abzuege.push(flachBox);

      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: vereint, werkzeuge: abzuege }, { signal })).koerper;
      return { handle: fertig, name: `${nKey}×${L}`, werkstoffId: "stahl" };
    }

    if (art === "linearfuehrung") {
      const mKey = Object.keys(MGN_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      if (!mKey) throw fehler(tr`Unbekannte Linearführung „${groesse}“ (erlaubt: MGN9H, MGN12H, MGN12C, MGN15H)`);
      const mg = MGN_TABELLE[mKey];
      const L = Math.max(60, Math.min(1000, laenge));
      const schieneRoh = (
        await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-mg.schieneB / 2, 0, 0], groesse: [mg.schieneB, L, mg.schieneH] } }, { signal })
      ).koerper;
      const wagenH = mg.gesamtH - mg.schieneH * 0.35;
      const wagenY0 = (L - mg.wagenL) / 2;
      const wagenZ0 = mg.gesamtH - wagenH;
      const wagen = (
        await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-mg.wagenB / 2, wagenY0, wagenZ0], groesse: [mg.wagenB, mg.wagenL, wagenH] } }, { signal })
      ).koerper;
      temp.push(schieneRoh, wagen);
      const vereint = (await kern.anfrage("boolean", { art: "vereinen", ziel: schieneRoh, werkzeuge: [wagen] }, { signal })).koerper;
      temp.push(vereint);

      const abzuege: Handle[] = [];
      // 4 Befestigungsbohrungen oben auf dem Laufwagen
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const loch = (
            await kern.anfrage(
              "primitiv",
              { def: { art: "zylinder", basis: [sx * (mg.lochX / 2), L / 2 + sy * (mg.lochY / 2), mg.gesamtH - 4.5], achse: [0, 0, 1], radius: mg.lochD / 2, hoehe: 5.5 } },
              { signal },
            )
          ).koerper;
          temp.push(loch);
          abzuege.push(loch);
        }
      }
      // Schienen-Befestigungslöcher außerhalb des Laufwagens (max. 20 für schnelles Boolean)
      const schritt = Math.max(mg.schieneTeilung, L / 20);
      for (let y = schritt * 0.5; y <= L - schritt * 0.5 + 1e-4; y += schritt) {
        if (y >= wagenY0 - 2 && y <= wagenY0 + mg.wagenL + 2) continue;
        const loch = (
          await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, y, -0.5], achse: [0, 0, 1], radius: mg.schieneLochD / 2, hoehe: mg.schieneH + 1 } }, { signal })
        ).koerper;
        temp.push(loch);
        abzuege.push(loch);
      }
      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: vereint, werkzeuge: abzuege }, { signal })).koerper;
      return { handle: fertig, name: `${mKey}×${L}`, werkstoffId: "edelstahl" };
    }

    if (art === "gt2_riemenscheibe") {
      const gKey = Object.keys(GT2_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      if (!gKey) throw fehler(tr`Unbekannte GT2-Riemenscheibe „${groesse}“ (erlaubt: 16T, 20T, 20T-8, 32T, 40T, 60T)`);
      const gt = GT2_TABELLE[gKey];
      const dw = (gt.z * 2) / Math.PI;
      const da = dw - 0.508;
      const df = da + 4;
      const riemenB = 6.5;
      const flanschH = 1.2;

      const nabe = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: gt.nabeD / 2, hoehe: gt.nabeH + 0.1 } }, { signal })).koerper;
      const fl1 = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, gt.nabeH], achse: [0, 0, 1], radius: df / 2, hoehe: flanschH + 0.1 } }, { signal })).koerper;
      const zahn = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, gt.nabeH + flanschH], achse: [0, 0, 1], radius: da / 2, hoehe: riemenB + 0.1 } }, { signal })).koerper;
      const fl2 = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, gt.nabeH + flanschH + riemenB], achse: [0, 0, 1], radius: df / 2, hoehe: flanschH } }, { signal })
      ).koerper;
      temp.push(nabe, fl1, zahn, fl2);
      const roh = (await kern.anfrage("boolean", { art: "vereinen", ziel: nabe, werkzeuge: [fl1, zahn, fl2] }, { signal })).koerper;
      temp.push(roh);
      const gesH = gt.nabeH + 2 * flanschH + riemenB;
      const bohr = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: gt.bohrung / 2, hoehe: gesH + 1 } }, { signal })).koerper;
      temp.push(bohr);
      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: roh, werkzeuge: [bohr] }, { signal })).koerper;
      return { handle: fertig, name: `GT2 ${gKey}`, werkstoffId: "alu" };
    }

    if (art === "hammermutter") {
      const hKey = Object.keys(HAMMERMUTTER_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      if (!hKey) throw fehler(tr`Unbekannte Hammermutter „${groesse}“ (erlaubt: 2020-M3..4040-M6)`);
      const hm = HAMMERMUTTER_TABELLE[hKey];
      const basisH = hm.hGesamt - hm.stegH;
      const basis = (
        await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-hm.breite / 2, -hm.tiefe / 2, 0], groesse: [hm.breite, hm.tiefe, basisH + 0.1] } }, { signal })
      ).koerper;
      const steg = (
        await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-hm.stegB / 2, -hm.tiefe / 2, basisH], groesse: [hm.stegB, hm.tiefe, hm.stegH] } }, { signal })
      ).koerper;
      temp.push(basis, steg);
      const roh = (await kern.anfrage("boolean", { art: "vereinen", ziel: basis, werkzeuge: [steg] }, { signal })).koerper;
      temp.push(roh);
      const loch = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: hm.gewindeD / 2, hoehe: hm.hGesamt + 1 } }, { signal })
      ).koerper;
      temp.push(loch);
      const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: roh, werkzeuge: [loch] }, { signal })).koerper;
      return { handle: fertig, name: tr`Hammermutter ${hKey}`, werkstoffId: "stahl" };
    }

    // Alu-Nutprofil (2020, 2040, 3030, 4040)
    const pKey = Object.keys(ALUPROFIL_TABELLE).find((x) => x === groesse);
    if (!pKey) throw fehler(tr`Unbekanntes Aluprofil „${groesse}“ (erlaubt: 2020, 2040, 3030, 4040)`);
    const ap = ALUPROFIL_TABELLE[pKey];
    const L = Math.max(10, Math.min(2000, laenge));
    const roh = (
      await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-ap.b / 2, -ap.h / 2, 0], groesse: [ap.b, ap.h, L] } }, { signal })
    ).koerper;
    temp.push(roh);
    const abzuege: Handle[] = [];
    // Mittenbohrungen (bei 2040 zwei Bohrungen bei y = ±10)
    const yZentren = ap.h > ap.b ? [-ap.b / 2, ap.b / 2] : [0];
    for (const cy of yZentren) {
      const zyl = (
        await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, cy, -0.5], achse: [0, 0, 1], radius: ap.lochD / 2, hoehe: L + 1 } }, { signal })
      ).koerper;
      temp.push(zyl);
      abzuege.push(zyl);
    }
    // Nuten an allen 4 Außenseiten
    for (const cy of yZentren) {
      for (const sx of [-1, 1]) {
        const x0 = sx < 0 ? -ap.b / 2 - 0.2 : ap.b / 2 - ap.nutT;
        const nut = (
          await kern.anfrage("primitiv", { def: { art: "quader", ecke: [x0, cy - ap.nutB / 2, -0.5], groesse: [ap.nutT + 0.2, ap.nutB, L + 1] } }, { signal })
        ).koerper;
        temp.push(nut);
        abzuege.push(nut);
      }
    }
    for (const sy of [-1, 1]) {
      const y0 = sy < 0 ? -ap.h / 2 - 0.2 : ap.h / 2 - ap.nutT;
      const nut = (
        await kern.anfrage("primitiv", { def: { art: "quader", ecke: [-ap.nutB / 2, y0, -0.5], groesse: [ap.nutB, ap.nutT + 0.2, L + 1] } }, { signal })
      ).koerper;
      temp.push(nut);
      abzuege.push(nut);
    }
    const fertig = (await kern.anfrage("boolean", { art: "abziehen", ziel: roh, werkzeuge: abzuege }, { signal })).koerper;
    return { handle: fertig, name: tr`Aluprofil ${pKey}×${L}`, werkstoffId: "alu" };
  } finally {
    if (temp.length) await kern.anfrage("freigeben", { handles: temp }).catch(() => {});
  }
}

async function normteilBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as
    | {
        art?: NormteilArt;
        groesse?: string;
        laenge?: number;
        mitGewinde?: boolean;
        position?: Vec3;
        alsKomponente?: boolean;
      }
    | undefined;

  let art: NormteilArt = par?.art ?? "schraube_zylinder";
  const defaultGroesse = (a: NormteilArt) =>
    a === "kugellager"
      ? "608"
      : a === "aluprofil"
        ? "2020"
        : a === "einschmelzmutter"
          ? "M3"
          : a === "nema"
            ? "NEMA17"
            : a === "linearfuehrung"
              ? "MGN12H"
              : a === "gt2_riemenscheibe"
                ? "20T"
                : a === "hammermutter"
                  ? "2020-M4"
                  : "M4";
  const defaultLaenge = (a: NormteilArt) => (a === "aluprofil" ? 100 : a === "nema" ? 40 : a === "linearfuehrung" ? 300 : 16);
  let groesse = par?.groesse ?? defaultGroesse(art);
  let laenge = par?.laenge ?? defaultLaenge(art);
  let mitGewinde = par?.mitGewinde === true;
  let position: Vec3 = par?.position ? [...par.position] : [0, 0, 0];
  const alsKomponente = par?.alsKomponente !== false;

  if (k.quelle === "nutzer" && !par) {
    for (;;) {
      const groessenListe =
        art === "kugellager"
          ? Object.keys(KUGELLAGER_TABELLE)
          : art === "aluprofil"
            ? Object.keys(ALUPROFIL_TABELLE)
            : art === "einschmelzmutter"
              ? Object.keys(EINSCHMELZMUTTER_TABELLE)
              : art === "nema"
                ? Object.keys(NEMA_TABELLE)
                : art === "linearfuehrung"
                  ? Object.keys(MGN_TABELLE)
                  : art === "gt2_riemenscheibe"
                    ? Object.keys(GT2_TABELLE)
                    : art === "hammermutter"
                      ? Object.keys(HAMMERMUTTER_TABELLE)
                      : [...GROESSEN];
      const gruppen: WahlGruppe[] = [
        {
          id: "art",
          name: tr("Normteil"),
          taste: "a",
          kompakt: true,
          optionen: [
            { wert: "schraube_zylinder", name: tr("Zylinderkopfschraube"), an: art === "schraube_zylinder" },
            { wert: "schraube_senkkopf", name: tr("Senkkopfschraube"), an: art === "schraube_senkkopf" },
            { wert: "mutter", name: tr("Sechskantmutter"), an: art === "mutter" },
            { wert: "scheibe", name: tr("Unterlegscheibe"), an: art === "scheibe" },
            { wert: "kugellager", name: tr("Kugellager"), an: art === "kugellager" },
            { wert: "aluprofil", name: tr("Aluprofil"), an: art === "aluprofil" },
            { wert: "einschmelzmutter", name: tr("Einschmelzmutter (Heat-Set)"), an: art === "einschmelzmutter" },
            { wert: "nema", name: tr("Schrittmotor (NEMA)"), an: art === "nema" },
            { wert: "linearfuehrung", name: tr("Linearführung (MGN)"), an: art === "linearfuehrung" },
            { wert: "gt2_riemenscheibe", name: tr("GT2-Riemenscheibe"), an: art === "gt2_riemenscheibe" },
            { wert: "hammermutter", name: tr("T-Nut-Hammermutter"), an: art === "hammermutter" },
          ],
        },
        {
          id: "groesse",
          name: tr("Größe"),
          taste: "g",
          kompakt: true,
          optionen: groessenListe.map((g) => ({ wert: g, name: g, an: g === groesse })),
        },
      ];
      const brauchtLaenge =
        art === "schraube_zylinder" || art === "schraube_senkkopf" || art === "aluprofil" || art === "nema" || art === "linearfuehrung";
      const r = await k.frage({
        hinweis: tr("Normteil einfügen – Art und Größe wählen, Punkt klicken oder Enter"),
        punkt: true,
        felder: brauchtLaenge ? [{ name: tr("Länge"), wert: laenge, einheit: "mm", min: 4, max: 2000 }] : [],
        gruppen,
        fertigErlaubt: true,
      });
      if (r.art === "wahl") {
        if (r.gruppe === "art") {
          art = r.wert as NormteilArt;
          groesse = defaultGroesse(art);
          laenge = defaultLaenge(art);
        } else if (r.gruppe === "groesse") {
          groesse = r.wert;
        }
        continue;
      }
      if (r.art === "punkt") {
        position = [...r.punkt.p];
        break;
      }
      if (r.art === "werte" && r.werte[0] !== undefined) {
        laenge = r.werte[0];
        break;
      }
      if (r.art === "fertig") break;
    }
  }

  // Wenn dieselbe Normteil-Komponente schon existiert, direkt eine verknüpfte Instanz anlegen!
  const gewSuffix = mitGewinde && (art === "schraube_zylinder" || art === "schraube_senkkopf" || art === "mutter") ? " (3D)" : "";
  const erwarteterName = (() => {
    if (art === "schraube_zylinder") return `ISO 4762 ${groesse.toUpperCase()}×${Math.max(4, Math.min(120, laenge))}${gewSuffix}`;
    if (art === "schraube_senkkopf") return `ISO 10642 ${groesse.toUpperCase()}×${Math.max(4, Math.min(120, laenge))}${gewSuffix}`;
    if (art === "mutter") return `ISO 4032 ${groesse.toUpperCase()}${gewSuffix}`;
    if (art === "scheibe") return `ISO 7089 ${groesse.toUpperCase()}`;
    if (art === "kugellager") return `DIN 625 ${groesse.toUpperCase()}`;
    if (art === "einschmelzmutter") {
      const eKey = Object.keys(EINSCHMELZMUTTER_TABELLE).find((x) => x.toUpperCase() === groesse.toUpperCase());
      const em = eKey ? EINSCHMELZMUTTER_TABELLE[eKey] : undefined;
      return eKey && em ? `Heat-Set ${eKey}×${em.laenge}${mitGewinde && em.dNenn >= 3 ? " (3D)" : ""}` : ""; // sprache: fest
    }
    if (art === "nema") return `${groesse.toUpperCase()}×${Math.max(20, Math.min(120, laenge))}`;
    if (art === "linearfuehrung") return `${groesse.toUpperCase()}×${Math.max(60, Math.min(1000, laenge))}`;
    if (art === "gt2_riemenscheibe") return `GT2 ${groesse.toUpperCase()}`;
    if (art === "hammermutter") return tr`Hammermutter ${groesse.toUpperCase()}`;
    return tr`Aluprofil ${groesse}×${Math.max(10, Math.min(2000, laenge))}`;
  })();

  if (alsKomponente) {
    const bestehende = z.szene.komponenten.find((x) => x.name === erwarteterName && x.objekte.length > 0);
    if (bestehende) {
      const quelle = z.szene.objekte.get(bestehende.objekte[0]);
      // Platzierung der Quell-Komponente kompensieren, damit die Instanz exakt bei `position` landet
      const platzierung = quelle ? matMal(verschiebung(position), invers(quelle.platzierung)) : verschiebung(position);
      const id = neueId("o");
      const inst: SzObjekt = {
        id,
        name: erwarteterName,
        art: "instanz",
        komponente: bestehende.id,
        platzierung,
        sichtbar: true,
        gesperrt: false,
      };
      k.uebernehmen(tr`Normteil ${erwarteterName}`, { szene: mitObjekt(z.szene, inst), auswahl: { objekte: [id], teile: [] } });
      meldung.value = { text: tr`Normteil „${erwarteterName}“ als verknüpfte Instanz eingefügt`, art: "info" };
      return;
    }
  }

  const gebaut = await normteilGeometrie(k.kern, art, groesse, laenge, mitGewinde, k.signal);
  const wDef = werkstoffVon(gebaut.werkstoffId);
  const id = neueId("o");
  const obj: SzObjekt = {
    id,
    name: gebaut.name,
    art: "koerper",
    handle: gebaut.handle,
    platzierung: verschiebung(position),
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
    ...(wDef ? { werkstoff: { id: wDef.id, name: wDef.name, dichte: wDef.dichte } } : {}),
  };

  let szene: Szene = mitObjekt(z.szene, obj);
  if (alsKomponente) {
    const komp = { id: neueId("k"), name: gebaut.name, objekte: [id] };
    szene = { ...szene, komponenten: [...szene.komponenten, komp] };
  }
  k.uebernehmen(tr`Normteil ${gebaut.name}`, { szene, auswahl: { objekte: [id], teile: [] } });
  meldung.value = { text: tr`Normteil „${gebaut.name}“ eingefügt`, art: "info" };
}

let angemeldet = false;
export function normteileBauAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(NORMTEIL_ID, normteilBefehl);
}
