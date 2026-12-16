// Baugruppen: Echte Komponenten & verknüpfte Instanzen (Etappe 3a Voll-CAD).
// Nutzt die im Schema bereits vorhandenen Strukturen `szene.komponenten` und `Objekt { art: "instanz", komponente }`.
//
// - baugruppe.komponente: gewählte Körper/Netzkörper als benannte Komponente anlegen (1-Undo).
// - baugruppe.instanz:    neue verknüpfte Instanz einer Komponente platzieren (folgt jeder Änderung der Quelle!).
// - baugruppe.aufloesen:  gewählte Instanzen in eigenständige Körper/Netze umwandeln (1-Undo).

import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { explosionAnwenden, type Huelle3, szeneAufBasis } from "../baugruppe/explosion.ts";
import { gelenkeNachfuehren, gelenkUrsprungAusFlaeche } from "../baugruppe/gelenke.ts";
import { EXPLOSION_ARTEN, type Explosion, GELENK_ARTEN, type Gelenk, type GelenkKopplung } from "../daten/schema.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";
import { instanzBlaetter, type InstanzObjekt } from "../szene/komponenten.ts";
import { mitObjekt, neueId, ohneObjekte, type Szene, type SzObjekt } from "../szene/szene.ts";
import { anwenden, EINS, einheit, invers, istStarrOderGleichmaessig, kreuz, matMal, minus, punkt, verschiebung } from "./mathe.ts";

export const KOMPONENTE_ID = "baugruppe.komponente";
export const INSTANZ_ID = "baugruppe.instanz";
export const AUFLOESEN_ID = "baugruppe.aufloesen";
export const GELENK_ID = "baugruppe.gelenk";
export const BEWEGEN_ID = "baugruppe.bewegen";
export const KOPPELN_ID = "baugruppe.koppeln";
export const GELENK_LOESCHEN_ID = "baugruppe.gelenkLoeschen";
export const EXPLOSION_ID = "baugruppe.explosion";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

function eindeutigerName(s: Szene, basis: string): string {
  const namen = new Set([...s.objekte.values()].map((o) => o.name));
  if (!namen.has(basis)) return basis;
  let n = 2;
  while (namen.has(`${basis} ${n}`)) n++;
  return `${basis} ${n}`;
}

function eindeutigerKomponentenName(s: Szene, basis: string): string {
  const namen = new Set(s.komponenten.map((k) => k.name));
  if (!namen.has(basis)) return basis;
  let n = 2;
  while (namen.has(`${basis} ${n}`)) n++;
  return `${basis} ${n}`;
}

// ── Komponente anlegen ───────────────────────────────────────────────────────────────────────────────────
async function komponenteBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { name?: string; objekte?: string[] } | undefined;
  const ids = (par?.objekte?.length ? par.objekte : z.auswahl.objekte).filter((id) => {
    const o = z.szene.objekte.get(id);
    return o && (o.art === "koerper" || o.art === "netz" || o.art === "instanz");
  });
  if (!ids.length) throw fehler(tr("Erst mindestens einen Körper oder eine Instanz wählen"));
  const erster = z.szene.objekte.get(ids[0])!;
  let name = par?.name?.trim() || eindeutigerKomponentenName(z.szene, erster.name);

  if (!par?.name && k.quelle === "nutzer") {
    const r = await k.frage({
      hinweis: tr("Name der Komponente eingeben, Enter legt sie an"),
      punkt: false,
      felder: [{ id: "Name", name: tr("Name"), art: "text", text: name }],
      fertigErlaubt: true,
    });
    if (r.art === "text" && r.text.trim()) name = r.text.trim();
  }

  const komp = { id: neueId("k"), name, objekte: [...new Set(ids)] };
  const szene: Szene = { ...z.szene, komponenten: [...z.szene.komponenten, komp] };
  k.uebernehmen(tr`Komponente „${name}“`, { szene, auswahl: z.auswahl });
  meldung.value = { text: tr`Komponente „${name}“ angelegt (${komp.objekte.length} ${komp.objekte.length === 1 ? tr("Teil") : tr("Teile")})`, art: "info" };
}

// ── Instanz einfügen ─────────────────────────────────────────────────────────────────────────────────────
async function instanzBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as { komponente?: string; versatz?: Vec3; name?: string } | undefined;
  if (!z.szene.komponenten.length) throw fehler(tr("Noch keine Komponente vorhanden – erst eine Komponente anlegen"));

  // Passende Komponente aus Parameter oder aktueller Auswahl ermitteln
  let kompId = par?.komponente;
  if (!kompId) {
    for (const id of z.auswahl.objekte) {
      const o = z.szene.objekte.get(id);
      if (o?.art === "instanz") {
        kompId = o.komponente;
        break;
      }
      const kGef = z.szene.komponenten.find((x) => x.objekte.includes(id));
      if (kGef) {
        kompId = kGef.id;
        break;
      }
    }
  }
  const findeKomp = (ref: string | undefined) =>
    ref ? z.szene.komponenten.find((x) => x.id === ref || x.name === ref) : z.szene.komponenten[0];
  let komp = findeKomp(kompId);
  if (!komp) throw fehler(tr`Komponente „${kompId ?? ""}“ gibt es nicht`);

  let versatz: Vec3 = par?.versatz ? [...par.versatz] : [40, 0, 0];

  if (!par?.versatz && k.quelle === "nutzer") {
    for (;;) {
      const gruppen: WahlGruppe[] =
        z.szene.komponenten.length > 1
          ? [
              {
                id: "komponente",
                name: tr("Komponente"),
                taste: "k",
                kompakt: true,
                optionen: z.szene.komponenten.map((x) => ({ wert: x.id, name: x.name, an: x.id === komp!.id })),
              },
            ]
          : [];
      const r = await k.frage({
        hinweis: tr("Zielpunkt anklicken oder Versatz X Y Z (mm) tippen, Enter fügt Instanz ein"),
        punkt: true,
        felder: [
          { id: "X", name: "X", einheit: "mm", wert: versatz[0], leer: 0 },
          { id: "Y", name: "Y", einheit: "mm", wert: versatz[1], leer: 0 },
          { id: "Z", name: "Z", einheit: "mm", wert: versatz[2], leer: 0 },
        ],
        fertigErlaubt: true,
        gruppen,
      });
      if (r.art === "wahl") {
        if (r.gruppe === "komponente") komp = findeKomp(r.wert) ?? komp;
        continue;
      }
      if (r.art === "punkt") {
        versatz = r.punkt.p;
        break;
      }
      if (r.art === "werte") {
        versatz = [r.werte[0] ?? 0, r.werte[1] ?? 0, r.werte[2] ?? 0];
        break;
      }
      if (r.art === "fertig") break;
    }
  }

  const jetzt = k.zustand();
  const instName = par?.name?.trim() || eindeutigerName(jetzt.szene, tr`${komp.name} (Instanz)`);
  const inst: InstanzObjekt = {
    id: neueId("i"),
    name: instName,
    art: "instanz",
    komponente: komp.id,
    platzierung: verschiebung(versatz),
    sichtbar: true,
    gesperrt: false,
  };
  const szene = mitObjekt(jetzt.szene, inst);
  k.uebernehmen(tr`Instanz „${instName}“`, { szene, auswahl: { objekte: [inst.id], teile: [] } });
}

// ── Instanz eigenständig machen ──────────────────────────────────────────────────────────────────────────
async function aufloesenBefehl(k: Kontext) {
  const z = k.zustand();
  const instanzen = z.auswahl.objekte
    .map((id) => z.szene.objekte.get(id))
    .filter((o): o is InstanzObjekt => o?.art === "instanz");
  if (!instanzen.length) throw fehler(tr("Erst mindestens eine Instanz wählen"));

  let szene = z.szene;
  const neueIds: string[] = [];
  const weg: string[] = [];
  const belegt: number[] = [];
  try {
    for (const inst of instanzen) {
      if (inst.gesperrt) continue;
      const blaetter = instanzBlaetter(z.szene, inst);
      if (!blaetter.length) {
        weg.push(inst.id);
        continue;
      }
      for (const b of blaetter) {
        const name = eindeutigerName(szene, blaetter.length === 1 ? inst.name : `${inst.name} · ${b.objekt.name}`);
        if (b.objekt.art === "koerper") {
          const starr = istStarrOderGleichmaessig(b.platzierung);
          let handle = b.objekt.handle;
          let platzierung = b.platzierung;
          if (starr) {
            const r = await k.kern.anfrage("einbacken", { handle: b.objekt.handle, matrix: b.platzierung }, { signal: k.signal });
            k.belegen(r.handle);
            belegt.push(r.handle);
            handle = r.handle;
            platzierung = EINS;
          }
          const neu: SzObjekt = {
            id: neueId("k"),
            name,
            art: "koerper",
            handle,
            platzierung,
            sichtbar: inst.sichtbar,
            gesperrt: false,
            druckbar: b.objekt.druckbar,
            flaechenFarben: [],
            ...(b.farbe && { farbe: b.farbe }),
            ...(b.werkstoff && { werkstoff: b.werkstoff }),
          };
          szene = mitObjekt(szene, neu);
          neueIds.push(neu.id);
        } else {
          const neu: SzObjekt = {
            id: neueId("n"),
            name,
            art: "netz",
            netz: b.objekt.netz,
            platzierung: b.platzierung,
            sichtbar: inst.sichtbar,
            gesperrt: false,
            druckbar: b.objekt.druckbar,
            ...(b.farbe && { farbe: b.farbe }),
            ...(b.werkstoff && { werkstoff: b.werkstoff }),
          };
          szene = mitObjekt(szene, neu);
          neueIds.push(neu.id);
        }
      }
      weg.push(inst.id);
    }
    if (!weg.length) throw fehler(tr("Die gewählte Instanz ist gesperrt"));
    szene = ohneObjekte(szene, weg);
    k.uebernehmen(tr("Instanz eigenständig machen"), { szene, auswahl: { objekte: neueIds, teile: [] } });
  } catch (e) {
    for (const h of belegt) k.freigeben(h);
    throw e;
  }
}

// ── Gelenk anlegen (baugruppe.gelenk) ────────────────────────────────────────────────────────────────────
async function gelenkBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as
    | {
        art?: (typeof GELENK_ARTEN)[number];
        a?: string;
        b?: string;
        flaecheA?: number;
        flaecheB?: number;
        umdrehen?: boolean;
        ursprungA?: Vec3;
        achseA?: Vec3;
        ursprungB?: Vec3;
        achseB?: Vec3;
        wert?: number;
        versatz?: number;
        min?: number;
        max?: number;
        kopplung?: { quelle: string; faktor: number; versatz?: number };
        name?: string;
      }
    | undefined;

  const findeObj = (ref?: string) =>
    ref ? (z.szene.objekte.get(ref) ?? [...z.szene.objekte.values()].find((x) => x.name === ref)) : undefined;

  // Zwei gewählte Teilflächen an verschiedenen Objekten unterstützen (Loch-auf-Loch / Fläche-auf-Fläche)
  const fTeile = z.auswahl.teile.filter((t) => t.art === "flaeche");
  const flaecheTeilA = fTeile[0];
  const flaecheTeilB = fTeile.find((t) => flaecheTeilA && t.objekt !== flaecheTeilA.objekt);

  let objA = findeObj(par?.a) ?? (flaecheTeilA && flaecheTeilB ? z.szene.objekte.get(flaecheTeilA.objekt) : undefined) ?? (z.auswahl.objekte[0] ? z.szene.objekte.get(z.auswahl.objekte[0]) : undefined);
  let objB = findeObj(par?.b) ?? (flaecheTeilA && flaecheTeilB ? z.szene.objekte.get(flaecheTeilB.objekt) : undefined) ?? (z.auswahl.objekte[1] ? z.szene.objekte.get(z.auswahl.objekte[1]) : undefined);
  if (!objA || !objB || objA.id === objB.id) {
    throw fehler(tr("Zwei verschiedene Objekte wählen (erst Bezugsobjekt, dann bewegliches Kindobjekt)"));
  }

  let art: (typeof GELENK_ARTEN)[number] = par?.art ?? "dreh";
  const flaecheATag = par?.flaecheA ?? (flaecheTeilA?.objekt === objA.id ? flaecheTeilA.tag : undefined);
  const flaecheBTag = par?.flaecheB ?? (flaecheTeilB?.objekt === objB.id ? flaecheTeilB.tag : undefined);

  let uAInfo: { ursprung: Vec3; achse: Vec3; art: "zylinder" | "eben" } | null = null;
  let uBInfo: { ursprung: Vec3; achse: Vec3; art: "zylinder" | "eben" } | null = null;
  if (flaecheATag !== undefined && objA.art === "koerper" && !par?.ursprungA && !par?.achseA) {
    const infoA = await k.kern.anfrage("info", { handle: objA.handle }, { signal: k.signal });
    uAInfo = gelenkUrsprungAusFlaeche(infoA, flaecheATag);
    if (!uAInfo) throw fehler(tr("Gewählte Fläche A muss eben oder zylindrisch sein"));
  }
  if (flaecheBTag !== undefined && objB.art === "koerper" && !par?.ursprungB && !par?.achseB) {
    const infoB = await k.kern.anfrage("info", { handle: objB.handle }, { signal: k.signal });
    uBInfo = gelenkUrsprungAusFlaeche(infoB, flaecheBTag);
    if (!uBInfo) throw fehler(tr("Gewählte Fläche B muss eben oder zylindrisch sein"));
  }

  const ursprungA: Vec3 = par?.ursprungA ? [...par.ursprungA] : uAInfo ? uAInfo.ursprung : [0, 0, 0];
  const achseA: Vec3 = par?.achseA ? [...par.achseA] : uAInfo ? uAInfo.achse : [0, 0, 1];
  const pWelt = anwenden(objA.platzierung, ursprungA);
  const a0Welt = anwenden(objA.platzierung, [0, 0, 0]);
  const aWelt = einheit(minus(anwenden(objA.platzierung, achseA), a0Welt));
  const invB = invers(objB.platzierung);
  const b0Lokal = anwenden(invB, [0, 0, 0]);
  const ursprungB: Vec3 = par?.ursprungB ? [...par.ursprungB] : uBInfo ? uBInfo.ursprung : anwenden(invB, pWelt);
  let achseB: Vec3;
  if (par?.achseB) {
    achseB = [...par.achseB];
  } else if (uBInfo) {
    // Zwei ebene Auflageflächen liegen standardmäßig gegeneinander (bündig); Zylinderachsen gleichsinnig
    const beideEben = uAInfo?.art === "eben" && uBInfo.art === "eben";
    const spiegeln = beideEben ? !par?.umdrehen : !!par?.umdrehen;
    achseB = spiegeln ? [-uBInfo.achse[0], -uBInfo.achse[1], -uBInfo.achse[2]] : uBInfo.achse;
  } else {
    achseB = einheit(minus(anwenden(invB, aWelt), b0Lokal));
  }
  const ausFlaechen = !!(uAInfo && uBInfo);
  let wert = par?.wert ?? 0;
  // War Teil B bereits um die Gelenkachse vorgedreht und wurden ursprungB/achseB automatisch abgeleitet,
  // diesen aktuellen Drehwinkel als Startwert übernehmen (nur wenn wert nicht ausdrücklich vorgegeben wurde)
  if (!ausFlaechen && par?.wert === undefined && !par?.ursprungB && !par?.achseB && (art === "dreh" || art === "zylindrisch")) {
    const aNorm = einheit(achseA);
    const bNorm = einheit(achseB);
    const mRel = matMal(invers(objA.platzierung), objB.platzierung);
    const rotVec = (m: readonly number[], v: Vec3): Vec3 => [
      m[0] * v[0] + m[4] * v[1] + m[8] * v[2],
      m[1] * v[0] + m[5] * v[1] + m[9] * v[2],
      m[2] * v[0] + m[6] * v[1] + m[10] * v[2],
    ];
    const ref: Vec3 = Math.abs(aNorm[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const uA = einheit(kreuz(aNorm, ref));
    // uB so wählen, dass R_align(bNorm -> aNorm) * uB == uA (bei bNorm ≈ aNorm gilt uB = uA)
    const dotAB = Math.max(-1, Math.min(1, punkt(bNorm, aNorm)));
    let uB: Vec3 = uA;
    if (dotAB < 1 - 1e-9 && dotAB > -1 + 1e-9) {
      const kAx = einheit(kreuz(bNorm, aNorm));
      const ang = -Math.acos(dotAB);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const kv = kreuz(kAx, uA);
      const kd = punkt(kAx, uA);
      uB = [
        uA[0] * ca + kv[0] * sa + kAx[0] * kd * (1 - ca),
        uA[1] * ca + kv[1] * sa + kAx[1] * kd * (1 - ca),
        uA[2] * ca + kv[2] * sa + kAx[2] * kd * (1 - ca),
      ];
    }
    const vA = einheit(rotVec(mRel, uB));
    const twist = (Math.atan2(punkt(kreuz(uA, vA), aNorm), punkt(uA, vA)) * 180) / Math.PI;
    if (Number.isFinite(twist) && Math.abs(twist) > 1e-4) wert = Math.round(twist * 1000) / 1000;
  }
  let versatz = par?.versatz ?? 0;

  if (k.quelle === "nutzer" && !par) {
    for (;;) {
      const r = await k.frage({
        hinweis: tr("Gelenkart wählen und mit Enter anlegen"),
        punkt: false,
        felder: art === "starr" ? [] : [{ name: art === "schiebe" ? tr("Position") : tr("Winkel"), wert, einheit: art === "schiebe" ? "mm" : "°" }],
        gruppen: [
          {
            id: "art",
            name: tr("Gelenk"),
            taste: "g",
            optionen: [
              { wert: "starr", name: tr("Starr"), an: art === "starr" },
              { wert: "dreh", name: tr("Drehgelenk"), an: art === "dreh" },
              { wert: "schiebe", name: tr("Schiebegelenk"), an: art === "schiebe" },
              { wert: "zylindrisch", name: tr("Zylindrisch"), an: art === "zylindrisch" },
            ],
          },
        ],
        fertigErlaubt: true,
      });
      if (r.art === "wahl" && (GELENK_ARTEN as readonly string[]).includes(r.wert)) {
        art = r.wert as (typeof GELENK_ARTEN)[number];
        continue;
      }
      if (r.art === "werte" && r.werte[0] !== undefined) {
        wert = r.werte[0];
        break;
      }
      if (r.art === "fertig") break;
    }
  }

  const artLabel: Record<(typeof GELENK_ARTEN)[number], string> = {
    starr: tr("Starr"),
    dreh: tr("Drehgelenk"),
    schiebe: tr("Schiebegelenk"),
    zylindrisch: tr("Zylindrisch"),
  };
  let kopplung: GelenkKopplung | undefined;
  let koppelQuelleId: string | null = null;
  if (par?.kopplung) {
    const q = (z.szene.gelenke ?? []).find((x) => x.id === par.kopplung!.quelle || x.name === par.kopplung!.quelle);
    if (!q) throw fehler(tr`Quellgelenk „${par.kopplung.quelle}“ gibt es nicht`);
    if (!Number.isFinite(par.kopplung.faktor) || par.kopplung.faktor === 0) {
      throw fehler(tr("Kopplungsfaktor darf nicht 0 sein"));
    }
    kopplung = { quelle: q.id, faktor: par.kopplung.faktor, versatz: par.kopplung.versatz ?? 0 };
    koppelQuelleId = q.id;
  }

  const name = par?.name?.trim() || `${artLabel[art]} ${objA.name} – ${objB.name}`;
  const neuGelenk: Gelenk = {
    id: neueId("j"),
    name,
    art,
    a: objA.id,
    b: objB.id,
    ursprungA,
    achseA,
    ursprungB,
    achseB,
    wert,
    versatz,
    ...(par?.min !== undefined && { min: par.min }),
    ...(par?.max !== undefined && { max: par.max }),
    ...(kopplung && { kopplung }),
  };

  const mitGelenk: Szene = { ...z.szene, gelenke: [...(z.szene.gelenke ?? []), neuGelenk] };
  const erg = koppelQuelleId
    ? gelenkeNachfuehren(mitGelenk, koppelQuelleId)
    : gelenkeNachfuehren(mitGelenk, neuGelenk.id, wert, versatz);
  const szene = erg ? erg.szene : mitGelenk;
  k.uebernehmen(tr`Gelenk „${name}“`, { szene, auswahl: { objekte: [objB.id], teile: [] } });
  meldung.value = { text: tr`Gelenk „${name}“ angelegt`, art: "info" };
}

// ── Gelenk fahren (baugruppe.bewegen) ────────────────────────────────────────────────────────────────────
async function bewegenBefehl(k: Kontext) {
  const z = k.zustand();
  const liste = z.szene.gelenke ?? [];
  if (!liste.length) throw fehler(tr("Keine Gelenke im Projekt vorhanden"));
  const par = k.parameter as { gelenk?: string; wert?: number; versatz?: number } | undefined;

  let g = par?.gelenk
    ? liste.find((x) => x.id === par.gelenk || x.name === par.gelenk)
    : liste.find((x) => z.auswahl.objekte.includes(x.b) || z.auswahl.objekte.includes(x.a)) ?? liste[0];
  if (!g) throw fehler(tr`Gelenk „${par?.gelenk ?? ""}“ gibt es nicht`);

  let wert = par?.wert ?? g.wert;
  let versatz = par?.versatz ?? g.versatz;

  if (k.quelle === "nutzer" && par?.wert === undefined) {
    const r = await k.frage({
      hinweis: tr`Gelenk „${g.name}“ – Zielwert eingeben`,
      punkt: false,
      felder: [
        {
          name: g.art === "schiebe" ? tr("Position") : tr("Winkel"),
          wert,
          einheit: g.art === "schiebe" ? "mm" : "°",
          ...(g.min !== undefined && { min: g.min }),
          ...(g.max !== undefined && { max: g.max }),
        },
      ],
      fertigErlaubt: true,
    });
    if (r.art === "werte" && r.werte[0] !== undefined) wert = r.werte[0];
  }

  const erg = gelenkeNachfuehren(z.szene, g.id, wert, versatz);
  if (!erg) throw fehler(tr("Gelenk konnte nicht bewegt werden"));
  const einheit = g.art === "schiebe" ? "mm" : "°";
  k.uebernehmen(tr`Gelenk ${g.name} → ${erg.gelenk.wert} ${einheit}`, { szene: erg.szene, auswahl: { objekte: [g.b], teile: [] } });
  meldung.value = { text: tr`Gelenk „${g.name}“ auf ${erg.gelenk.wert} ${einheit} gefahren`, art: "info" };
}

// ── Gelenk lösen (baugruppe.gelenkLoeschen) ──────────────────────────────────────────────────────────────
async function gelenkLoeschenBefehl(k: Kontext) {
  const z = k.zustand();
  const liste = z.szene.gelenke ?? [];
  if (!liste.length) throw fehler(tr("Keine Gelenke im Projekt vorhanden"));
  const par = k.parameter as { gelenk?: string } | undefined;
  const g = par?.gelenk
    ? liste.find((x) => x.id === par.gelenk || x.name === par.gelenk)
    : liste.find((x) => z.auswahl.objekte.includes(x.b) || z.auswahl.objekte.includes(x.a));
  if (!g) throw fehler(tr("Kein passendes Gelenk gefunden"));
  const rest = liste.filter((x) => x.id !== g.id);
  const szene: Szene = { ...z.szene, ...(rest.length ? { gelenke: rest } : { gelenke: undefined }) };
  k.uebernehmen(tr`Gelenk „${g.name}“ gelöst`, { szene, auswahl: z.auswahl });
  meldung.value = { text: tr`Gelenk „${g.name}“ entfernt`, art: "info" };
}

// ── Explosionsansicht (baugruppe.explosion) ──────────────────────────────────────────────────────────────
function netzWeltHuelle(pos: Float32Array, m: Matrix4): Huelle3 | null {
  if (!pos.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    const p = anwenden(m, [pos[i], pos[i + 1], pos[i + 2]]);
    for (let a = 0; a < 3; a++) {
      if (p[a] < min[a]) min[a] = p[a];
      if (p[a] > max[a]) max[a] = p[a];
    }
  }
  return { min, max };
}

async function teileHuellen(k: Kontext, szene: Szene): Promise<Map<string, Huelle3>> {
  const aus = new Map<string, Huelle3>();
  for (const o of szene.objekte.values()) {
    if (!o.sichtbar || o.gesperrt) continue;
    if (o.art === "koerper") {
      const h = await k.kern.anfrage("huelle", { handle: o.handle, matrix: o.platzierung }, { signal: k.signal });
      aus.set(o.id, { min: h.min, max: h.max });
    } else if (o.art === "netz") {
      const h = netzWeltHuelle(o.netz.positionen, o.platzierung);
      if (h) aus.set(o.id, h);
    } else if (o.art === "instanz") {
      const blaetter = instanzBlaetter(szene, o);
      const min: Vec3 = [Infinity, Infinity, Infinity];
      const max: Vec3 = [-Infinity, -Infinity, -Infinity];
      let hat = false;
      for (const b of blaetter) {
        const h =
          b.objekt.art === "koerper"
            ? await k.kern.anfrage("huelle", { handle: b.objekt.handle, matrix: b.platzierung }, { signal: k.signal })
            : netzWeltHuelle(b.objekt.netz.positionen, b.platzierung);
        if (!h) continue;
        hat = true;
        for (let a = 0; a < 3; a++) {
          if (h.min[a] < min[a]) min[a] = h.min[a];
          if (h.max[a] > max[a]) max[a] = h.max[a];
        }
      }
      if (hat) aus.set(o.id, { min, max });
    }
  }
  return aus;
}

async function explosionBefehl(k: Kontext) {
  const z = k.zustand();
  const par = k.parameter as
    | { art?: Explosion["art"]; faktor?: number; abstand?: number; zuruecksetzen?: boolean }
    | undefined;

  let art: Explosion["art"] = par?.art ?? z.szene.explosion?.art ?? "radial";
  let faktor = par?.zuruecksetzen ? 0 : (par?.faktor ?? (z.szene.explosion ? z.szene.explosion.faktor : 1));
  const abstand = par?.abstand;

  if (!par && k.quelle === "nutzer") {
    for (;;) {
      const gruppen: WahlGruppe[] = [
        {
          id: "art",
          name: tr("Art"),
          taste: "a",
          kompakt: true,
          optionen: EXPLOSION_ARTEN.map((a) => ({
            wert: a,
            name: a === "radial" ? tr("Radial") : a === "stapel" ? tr("Stapel (Z)") : a.toUpperCase(),
            an: art === a,
          })),
        },
      ];
      const r = await k.frage({
        hinweis: tr("Explosionsfaktor eingeben (0 = zusammenbauen), Enter übernimmt"),
        punkt: false,
        felder: [{ id: "Faktor", name: tr("Faktor"), wert: faktor, min: 0, max: 10, schritt: 0.1 }],
        fertigErlaubt: true,
        gruppen,
      });
      if (r.art === "wahl" && r.gruppe === "art") {
        art = r.wert as Explosion["art"];
        continue;
      }
      if (r.art === "werte" && r.werte[0] !== undefined) {
        faktor = r.werte[0];
        break;
      }
      if (r.art === "fertig") break;
    }
  }

  const brauchtHuellen =
    faktor > 0 && !(z.szene.explosion && z.szene.explosion.art === art && abstand === undefined);
  const huellen = brauchtHuellen ? await teileHuellen(k, szeneAufBasis(z.szene)) : new Map<string, Huelle3>();
  const szeneNeu = explosionAnwenden(z.szene, huellen, {
    art,
    faktor,
    abstand,
    zuruecksetzen: par?.zuruecksetzen || faktor === 0,
  });
  const schrittName =
    faktor === 0 || par?.zuruecksetzen
      ? tr("Baugruppe zusammengebaut")
      : tr`Explosionsansicht (${Math.round(faktor * 100)} %)`;
  k.uebernehmen(schrittName, { szene: szeneNeu, auswahl: z.auswahl });
  meldung.value = {
    text:
      faktor === 0 || par?.zuruecksetzen
        ? tr("Baugruppe wieder zusammengebaut")
        : tr`Explosionsansicht aktiv (${Math.round(faktor * 100)} %, ${art})`,
    art: "info",
  };
}

// ── Bewegungskopplung (baugruppe.koppeln) ────────────────────────────────────────────────────────────────
async function koppelnBefehl(k: Kontext) {
  const z = k.zustand();
  const liste = z.szene.gelenke ?? [];
  if (liste.length < 2) throw fehler(tr("Für eine Bewegungskopplung werden mindestens zwei Gelenke benötigt"));
  const par = k.parameter as { gelenk?: string; quelle: string | null; faktor?: number; versatz?: number } | undefined;

  const findeGelenk = (ref?: string) => (ref ? liste.find((x) => x.id === ref || x.name === ref) : undefined);
  const ziel = par?.gelenk !== undefined
    ? findeGelenk(par.gelenk)
    : liste.find((x) => z.auswahl.objekte.includes(x.b)) ?? liste[liste.length - 1];
  if (!ziel) throw fehler(par?.gelenk ? tr`Gelenk „${par.gelenk}“ gibt es nicht` : tr("Kein Zielgelenk gefunden"));

  if (par?.quelle === null) {
    const neueGelenke = liste.map((x) => {
      if (x.id !== ziel.id) return x;
      const { kopplung: _weg, ...rest } = x;
      return rest;
    });
    k.uebernehmen(tr`Kopplung an „${ziel.name}“ gelöst`, { szene: { ...z.szene, gelenke: neueGelenke }, auswahl: z.auswahl });
    meldung.value = { text: tr`Bewegungskopplung an „${ziel.name}“ gelöst`, art: "info" };
    return;
  }

  let quelle = par?.quelle !== undefined ? findeGelenk(par.quelle) : liste.find((x) => x.id !== ziel.id);
  let faktor = par?.faktor ?? 1;
  const versatz = par?.versatz ?? 0;

  if (k.quelle === "nutzer" && !par) {
    const r = await k.frage({
      hinweis: tr`Bewegungskopplung für „${ziel.name}“ – Übersetzungsfaktor eingeben`,
      punkt: false,
      felder: [{ name: tr("Faktor"), wert: faktor }],
      fertigErlaubt: true,
    });
    if (r.art === "werte" && r.werte[0] !== undefined) faktor = r.werte[0];
  }

  if (!quelle) throw fehler(tr`Quellgelenk „${par?.quelle ?? ""}“ gibt es nicht`);
  if (quelle.id === ziel.id) throw fehler(tr("Ein Gelenk kann nicht mit sich selbst gekoppelt werden"));
  if (!Number.isFinite(faktor) || faktor === 0) throw fehler(tr("Kopplungsfaktor darf nicht 0 sein"));

  // Zyklusprüfung entlang kopplung.quelle
  let pruef: Gelenk | undefined = quelle;
  const gesehen = new Set<string>([ziel.id]);
  while (pruef?.kopplung) {
    if (gesehen.has(pruef.kopplung.quelle)) {
      throw fehler(tr("Diese Bewegungskopplung würde einen Zyklus erzeugen"));
    }
    gesehen.add(pruef.id);
    pruef = liste.find((x) => x.id === pruef!.kopplung!.quelle);
  }

  const neueGelenke = liste.map((x) =>
    x.id === ziel.id ? { ...x, kopplung: { quelle: quelle!.id, faktor, versatz } } : x,
  );
  const mitKopplung: Szene = { ...z.szene, gelenke: neueGelenke };
  const erg = gelenkeNachfuehren(mitKopplung, quelle.id);
  const szene = erg ? erg.szene : mitKopplung;
  k.uebernehmen(tr`Kopplung ${quelle.name} → ${ziel.name}`, { szene, auswahl: { objekte: [ziel.b], teile: [] } });
  meldung.value = { text: tr`Gelenk „${ziel.name}“ mit „${quelle.name}“ gekoppelt (Faktor ${faktor})`, art: "info" };
}

let angemeldet = false;
export function baugruppeAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(KOMPONENTE_ID, komponenteBefehl);
  ausfuehrungSetzen(INSTANZ_ID, instanzBefehl);
  ausfuehrungSetzen(AUFLOESEN_ID, aufloesenBefehl);
  ausfuehrungSetzen(GELENK_ID, gelenkBefehl);
  ausfuehrungSetzen(BEWEGEN_ID, bewegenBefehl);
  ausfuehrungSetzen(KOPPELN_ID, koppelnBefehl);
  ausfuehrungSetzen(GELENK_LOESCHEN_ID, gelenkLoeschenBefehl);
  ausfuehrungSetzen(EXPLOSION_ID, explosionBefehl);
}
