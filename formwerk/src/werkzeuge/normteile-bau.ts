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
  | "aluprofil";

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
  const defaultGroesse = (a: NormteilArt) => (a === "kugellager" ? "608" : a === "aluprofil" ? "2020" : "M4");
  const defaultLaenge = (a: NormteilArt) => (a === "aluprofil" ? 100 : 16);
  let groesse = par?.groesse ?? defaultGroesse(art);
  let laenge = par?.laenge ?? defaultLaenge(art);
  let mitGewinde = par?.mitGewinde === true;
  let position: Vec3 = par?.position ? [...par.position] : [0, 0, 0];
  const alsKomponente = par?.alsKomponente !== false;

  if (k.quelle === "nutzer" && !par) {
    for (;;) {
      const groessenListe =
        art === "kugellager" ? Object.keys(KUGELLAGER_TABELLE) : art === "aluprofil" ? Object.keys(ALUPROFIL_TABELLE) : [...GROESSEN];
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
      const brauchtLaenge = art === "schraube_zylinder" || art === "schraube_senkkopf" || art === "aluprofil";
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
  const erwarteterName =
    art === "schraube_zylinder"
      ? `ISO 4762 ${groesse.toUpperCase()}×${Math.max(4, Math.min(120, laenge))}${gewSuffix}`
      : art === "schraube_senkkopf"
        ? `ISO 10642 ${groesse.toUpperCase()}×${Math.max(4, Math.min(120, laenge))}${gewSuffix}`
        : art === "mutter"
          ? `ISO 4032 ${groesse.toUpperCase()}${gewSuffix}`
          : art === "scheibe"
            ? `ISO 7089 ${groesse.toUpperCase()}`
            : art === "kugellager"
              ? `DIN 625 ${groesse.toUpperCase()}`
              : tr`Aluprofil ${groesse}×${Math.max(10, Math.min(2000, laenge))}`;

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
